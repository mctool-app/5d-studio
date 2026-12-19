(function (global) {
  "use strict";

  const TEX_VS_SOURCE = `
    attribute vec4 aPosition;
    attribute vec2 aUV;
    uniform mat4 uProjectionMatrix;
    varying highp vec2 vUV;
    void main(void) {
      gl_Position = uProjectionMatrix * aPosition;
      vUV = aUV;
    }
  `;

  const TEX_FS_SOURCE = `
    precision mediump float;
    uniform lowp vec4 uColor;
    uniform sampler2D uSampler;
    uniform float uAlphaCutout;
    varying highp vec2 vUV;
    void main(void) {
      vec4 tex = texture2D(uSampler, vUV);
      if (uAlphaCutout > 0.5 && tex.a < 0.05) {
        discard;
      }
      gl_FragColor = tex * uColor;
    }
  `;

  const LINE_VS_SOURCE = `
    attribute vec4 aPosition;
    uniform mat4 uProjectionMatrix;
    void main(void) {
      gl_Position = uProjectionMatrix * aPosition;
    }
  `;

  const LINE_FS_SOURCE = `
    precision mediump float;
    uniform lowp vec4 uColor;
    void main(void) {
      gl_FragColor = uColor;
    }
  `;

  const BG_PRESETS = {
    dark: [0.063, 0.122, 0.153, 1.0],
    gray: [0.285, 0.318, 0.345, 1.0],
    light: [0.855, 0.882, 0.902, 1.0]
  };

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error("シェーダーのコンパイルに失敗しました: " + info);
    }
    return shader;
  }

  function createProgram(gl, vsSource, fsSource, attribs) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    if (attribs) {
      for (const [name, loc] of Object.entries(attribs)) {
        gl.bindAttribLocation(prog, loc, name);
      }
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error("シェーダープログラムのリンクに失敗しました: " + info);
    }
    return prog;
  }

  class Renderer {
    constructor(canvas, options) {
      const opts = options || {};
      this.canvas = canvas;
      this.isThumbnail = !!opts.isThumbnail;
      const gl = canvas.getContext("webgl", {
        alpha: this.isThumbnail,
        antialias: true,
        preserveDrawingBuffer: this.isThumbnail
      }) || canvas.getContext("experimental-webgl", {
        alpha: this.isThumbnail,
        antialias: true,
        preserveDrawingBuffer: this.isThumbnail
      });
      if (!gl) {
        throw new Error("WebGLがサポートされていません。");
      }
      this.gl = gl;

      // Textured unlit program
      this.texProgram = createProgram(gl, TEX_VS_SOURCE, TEX_FS_SOURCE, { aPosition: 0, aUV: 1 });
      this.texLoc = {
        aPosition: gl.getAttribLocation(this.texProgram, "aPosition"),
        aUV: gl.getAttribLocation(this.texProgram, "aUV"),
        uProjectionMatrix: gl.getUniformLocation(this.texProgram, "uProjectionMatrix"),
        uSampler: gl.getUniformLocation(this.texProgram, "uSampler"),
        uColor: gl.getUniformLocation(this.texProgram, "uColor"),
        uAlphaCutout: gl.getUniformLocation(this.texProgram, "uAlphaCutout")
      };

      // Flat line/marker program
      this.lineProgram = createProgram(gl, LINE_VS_SOURCE, LINE_FS_SOURCE, { aPosition: 0 });
      this.lineLoc = {
        aPosition: gl.getAttribLocation(this.lineProgram, "aPosition"),
        uProjectionMatrix: gl.getUniformLocation(this.lineProgram, "uProjectionMatrix"),
        uColor: gl.getUniformLocation(this.lineProgram, "uColor")
      };

      // Buffers
      this.posBuf = gl.createBuffer();
      this.uvBuf = gl.createBuffer();
      this.wireBuf = gl.createBuffer();
      this.gridMinorBuf = gl.createBuffer();
      this.gridMajorBuf = gl.createBuffer();
      this.axesBufs = {
        x: gl.createBuffer(),
        y: gl.createBuffer(),
        zPos: gl.createBuffer(),
        zNeg: gl.createBuffer()
      };
      this.locatorBuf = gl.createBuffer();

      this.vertexCount = 0;
      this.wireVertexCount = 0;
      this.gridMinorCount = 0;
      this.gridMajorCount = 0;
      this.model = null;
      this.highlightedRanges = [];
      this.locators = [];

      // Fallback 1x1 white texture
      this.whiteTexture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.whiteTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

      this.texture = this.whiteTexture;
      this.customTexture = null;

      // View state (orbit camera)
      this.fovRad = (45 * Math.PI) / 180;
      this.target = vec3.fromValues(0, 16, 0);
      this.yaw = 0.48;
      this.pitch = 0.22;
      this.distance = 62;

      this.projMat = mat4.create();
      this.viewMat = mat4.create();
      this.viewProjMat = mat4.create();
      this.invViewProjMat = mat4.create();

      // Display options
      this.bgPreset = "dark";
      this.showGrid = !this.isThumbnail;
      this.showAxes = !this.isThumbnail;
      this.showWireframe = false;
      this.alphaBlend = true;
      this.backfaceCull = false;
      this.dimUnselected = true;
      this.previewFlipX = false;

      // Callbacks
      this.onViewChange = null;

      this.initStaticGeometry();
      this.updateCameraMatrices();

      if (!this.isThumbnail) {
        this.bindInteraction();
      }
    }

    initStaticGeometry() {
      const gl = this.gl;
      const extent = 64;
      const step = 4;
      const minorVerts = [];
      const majorVerts = [];

      for (let i = -extent; i <= extent; i += step) {
        if (i === 0) continue; // drawn by axes
        const target = i % 16 === 0 ? majorVerts : minorVerts;
        target.push(i, 0, -extent, i, 0, extent);
        target.push(-extent, 0, i, extent, 0, i);
      }
      // Subtle center lines along Y=0 where axes don't cover negative X
      majorVerts.push(-extent, 0, 0, 0, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.gridMinorBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(minorVerts), gl.STATIC_DRAW);
      this.gridMinorCount = minorVerts.length / 3;

      gl.bindBuffer(gl.ARRAY_BUFFER, this.gridMajorBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(majorVerts), gl.STATIC_DRAW);
      this.gridMajorCount = majorVerts.length / 3;

      gl.bindBuffer(gl.ARRAY_BUFFER, this.axesBufs.x);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0.02, 0, extent, 0.02, 0]), gl.STATIC_DRAW);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.axesBufs.y);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 0, 48, 0]), gl.STATIC_DRAW);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.axesBufs.zPos);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0.02, 0, 0, 0.02, extent]), gl.STATIC_DRAW);

      // -Z front direction marker line (slightly brighter cyan-blue arrow on floor)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.axesBufs.zNeg);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([
          0, 0.03, 0, 0, 0.03, -24,
          0, 0.03, -24, -2.5, 0.03, -20.5,
          0, 0.03, -24, 2.5, 0.03, -20.5
        ]),
        gl.STATIC_DRAW
      );
    }

    getCssSize() {
      if (this.isThumbnail) {
        return { width: this.canvas.width, height: this.canvas.height };
      }
      return {
        width: Math.max(1, this.canvas.clientWidth || this.canvas.width),
        height: Math.max(1, this.canvas.clientHeight || this.canvas.height)
      };
    }

    resizeIfNeeded() {
      if (this.isThumbnail) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = Math.max(1, Math.floor(this.canvas.clientWidth));
      const cssH = Math.max(1, Math.floor(this.canvas.clientHeight));
      const targetW = Math.max(1, Math.floor(cssW * dpr));
      const targetH = Math.max(1, Math.floor(cssH * dpr));
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }
    }

    getEyePosition() {
      const cosPitch = Math.cos(this.pitch);
      return vec3.fromValues(
        this.target[0] + this.distance * cosPitch * Math.sin(this.yaw),
        this.target[1] + this.distance * Math.sin(this.pitch),
        this.target[2] - this.distance * cosPitch * Math.cos(this.yaw)
      );
    }

    updateCameraMatrices() {
      const { width, height } = this.getCssSize();
      const aspect = width / Math.max(1, height);
      mat4.perspective(this.projMat, this.fovRad, aspect, 0.5, 1000.0);
      const eye = this.getEyePosition();
      mat4.lookAt(this.viewMat, eye, this.target, [0, 1, 0]);
      mat4.mul(this.viewProjMat, this.projMat, this.viewMat);
      mat4.invert(this.invViewProjMat, this.viewProjMat);
    }

    toDisplayPoint(point) {
      return this.previewFlipX ? [-point[0], point[1], point[2]] : [point[0], point[1], point[2]];
    }

    fromDisplayPoint(point) {
      return this.previewFlipX ? [-point[0], point[1], point[2]] : [point[0], point[1], point[2]];
    }

    sceneToScreen(point) {
      this.updateCameraMatrices();
      const { width, height } = this.getCssSize();
      const p = vec4.fromValues(point[0], point[1], point[2], 1.0);
      vec4.transformMat4(p, p, this.viewProjMat);
      if (p[3] <= 1e-5) {
        return [0, 0, -1, p[3]];
      }
      const ndcX = p[0] / p[3];
      const ndcY = p[1] / p[3];
      const ndcZ = p[2] / p[3];
      return [
        (ndcX * 0.5 + 0.5) * width,
        (0.5 - ndcY * 0.5) * height,
        ndcZ,
        p[3]
      ];
    }

    screenToScene(point) {
      this.updateCameraMatrices();
      const { width, height } = this.getCssSize();
      const ndcX = (point[0] / width) * 2 - 1;
      const ndcY = 1 - (point[1] / height) * 2;
      const p = vec4.fromValues(ndcX, ndcY, point[2], 1.0);
      vec4.transformMat4(p, p, this.invViewProjMat);
      if (Math.abs(p[3]) < 1e-6) {
        return vec3.create();
      }
      return vec3.fromValues(p[0] / p[3], p[1] / p[3], p[2] / p[3]);
    }

    panByScreenDelta(dx, dy) {
      this.updateCameraMatrices();
      const { height } = this.getCssSize();
      const worldHeight = 2 * this.distance * Math.tan(this.fovRad * 0.5);
      const scale = worldHeight / Math.max(1, height);

      // Camera right = row 0 of viewMat, camera up = row 1 of viewMat
      const rightX = this.viewMat[0], rightY = this.viewMat[4], rightZ = this.viewMat[8];
      const upX = this.viewMat[1], upY = this.viewMat[5], upZ = this.viewMat[9];

      this.target[0] += (-dx * rightX + dy * upX) * scale;
      this.target[1] += (-dx * rightY + dy * upY) * scale;
      this.target[2] += (-dx * rightZ + dy * upZ) * scale;
      this.updateCameraMatrices();
      if (this.onViewChange) this.onViewChange();
    }

    rotateByDelta(dx, dy) {
      this.yaw -= dx * 0.0085;
      this.pitch += dy * 0.0085;
      const limit = Math.PI * 0.5 - 0.025;
      if (this.pitch > limit) this.pitch = limit;
      if (this.pitch < -limit) this.pitch = -limit;
      this.updateCameraMatrices();
      if (this.onViewChange) this.onViewChange();
    }

    zoomByFactor(factor) {
      this.distance *= factor;
      if (this.distance < 4) this.distance = 4;
      if (this.distance > 420) this.distance = 420;
      this.updateCameraMatrices();
      if (this.onViewChange) this.onViewChange();
    }

    setCameraPreset(preset, bounds) {
      const b = bounds || (this.model ? this.model.bounds : null);
      if (preset === "front") {
        this.yaw = 0;
        this.pitch = 0;
      } else if (preset === "back") {
        this.yaw = Math.PI;
        this.pitch = 0;
      } else if (preset === "left") {
        // Character's left (-X side)
        this.yaw = -Math.PI / 2;
        this.pitch = 0;
      } else if (preset === "right") {
        // Character's right (+X side)
        this.yaw = Math.PI / 2;
        this.pitch = 0;
      } else if (preset === "top") {
        this.yaw = 0;
        this.pitch = Math.PI / 2 - 0.03;
      } else if (preset === "reset") {
        this.yaw = 0.48;
        this.pitch = 0.22;
        this.fitToBounds(b);
        return;
      } else if (preset === "fit") {
        this.fitToBounds(b);
        return;
      }
      this.updateCameraMatrices();
      if (this.onViewChange) this.onViewChange();
    }

    fitToBounds(bounds) {
      const b = bounds || (this.model ? this.model.bounds : null);
      if (!b) {
        vec3.set(this.target, 0, 16, 0);
        this.distance = 62;
      } else {
        const cx = this.previewFlipX ? -b.center[0] : b.center[0];
        vec3.set(this.target, cx, b.center[1], b.center[2]);
        const r = Math.max(6, b.radius || 16);
        const halfFov = this.fovRad * 0.5;
        this.distance = Math.max(12, Math.min(320, (r / Math.sin(halfFov)) * 1.25));
      }
      this.updateCameraMatrices();
      if (this.onViewChange) this.onViewChange();
    }

    bindInteraction() {
      const canvas = this.canvas;
      const pointers = new Map();
      let lastPinchDist = null;
      let lastPinchMid = null;
      let mode = null; // "orbit" | "pan"

      canvas.addEventListener("contextmenu", (ev) => ev.preventDefault());

      canvas.addEventListener("pointerdown", (ev) => {
        // Ignore non-primary only if not right/middle
        canvas.setPointerCapture(ev.pointerId);
        pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

        if (pointers.size === 1) {
          if (ev.button === 1 || ev.button === 2 || ev.shiftKey) {
            mode = "pan";
          } else {
            mode = "orbit";
          }
          canvas.style.cursor = mode === "pan" ? "grabbing" : "move";
        } else if (pointers.size === 2) {
          mode = "touch-gesture";
          const pts = Array.from(pointers.values());
          lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          lastPinchMid = {
            x: (pts[0].x + pts[1].x) * 0.5,
            y: (pts[0].y + pts[1].y) * 0.5
          };
        }
      });

      canvas.addEventListener("pointermove", (ev) => {
        if (!pointers.has(ev.pointerId)) return;
        const prev = pointers.get(ev.pointerId);
        const dx = ev.clientX - prev.x;
        const dy = ev.clientY - prev.y;
        pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

        if (pointers.size === 1) {
          if (mode === "pan" || ev.shiftKey) {
            this.panByScreenDelta(dx, dy);
          } else {
            this.rotateByDelta(dx, dy);
          }
        } else if (pointers.size >= 2) {
          const pts = Array.from(pointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const mid = {
            x: (pts[0].x + pts[1].x) * 0.5,
            y: (pts[0].y + pts[1].y) * 0.5
          };
          if (lastPinchDist && dist > 1) {
            this.zoomByFactor(lastPinchDist / dist);
          }
          if (lastPinchMid) {
            this.panByScreenDelta(mid.x - lastPinchMid.x, mid.y - lastPinchMid.y);
          }
          lastPinchDist = dist;
          lastPinchMid = mid;
        }
      });

      function endPointer(ev) {
        pointers.delete(ev.pointerId);
        if (pointers.size < 2) {
          lastPinchDist = null;
          lastPinchMid = null;
        }
        if (pointers.size === 0) {
          mode = null;
          canvas.style.cursor = "grab";
        }
      }

      canvas.addEventListener("pointerup", endPointer);
      canvas.addEventListener("pointercancel", endPointer);

      canvas.addEventListener(
        "wheel",
        (ev) => {
          ev.preventDefault();
          const factor = ev.deltaY > 0 ? 1.12 : 1 / 1.12;
          this.zoomByFactor(factor);
        },
        { passive: false }
      );
    }

    setModel(model) {
      this.model = model;
      this.rebuildModelBuffers();
    }

    rebuildModelBuffers() {
      const gl = this.gl;
      if (!this.model) {
        this.vertexCount = 0;
        this.wireVertexCount = 0;
        return;
      }

      const verts = this.model.createVertexArray(this.previewFlipX);
      const uvs = this.model.createUVArray();
      const wire = this.model.createWireframeArray(this.previewFlipX);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
      this.vertexCount = verts.length / 3;

      gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.wireBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(wire), gl.STATIC_DRAW);
      this.wireVertexCount = wire.length / 3;
    }

    setTexture(img) {
      const gl = this.gl;
      if (!img) {
        this.texture = this.whiteTexture;
        return;
      }
      if (this.customTexture) {
        gl.deleteTexture(this.customTexture);
      }
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.customTexture = tex;
      this.texture = tex;
    }

    setHighlightedRanges(ranges) {
      this.highlightedRanges = Array.isArray(ranges) ? ranges : [];
    }

    setLocators(locators) {
      this.locators = Array.isArray(locators) ? locators : [];
    }

    render() {
      this.resizeIfNeeded();
      this.updateCameraMatrices();

      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);

      if (this.isThumbnail) {
        gl.clearColor(0, 0, 0, 0);
      } else {
        const bg = BG_PRESETS[this.bgPreset] || BG_PRESETS.dark;
        gl.clearColor(bg[0], bg[1], bg[2], bg[3]);
      }

      gl.clearDepth(1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      if (this.backfaceCull) {
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
      } else {
        gl.disable(gl.CULL_FACE);
      }

      if (this.alphaBlend) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.disable(gl.BLEND);
      }

      // 1. Floor grid and axes (behind/with depth)
      if (!this.isThumbnail && (this.showGrid || this.showAxes)) {
        gl.useProgram(this.lineProgram);
        gl.uniformMatrix4fv(this.lineLoc.uProjectionMatrix, false, this.viewProjMat);
        gl.enableVertexAttribArray(this.lineLoc.aPosition);
        if (this.texLoc.aUV >= 0) gl.disableVertexAttribArray(this.texLoc.aUV);

        const isLight = this.bgPreset === "light";

        if (this.showGrid) {
          gl.bindBuffer(gl.ARRAY_BUFFER, this.gridMinorBuf);
          gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
          gl.uniform4fv(
            this.lineLoc.uColor,
            isLight ? [0.65, 0.70, 0.74, 0.45] : [0.24, 0.34, 0.40, 0.38]
          );
          gl.drawArrays(gl.LINES, 0, this.gridMinorCount);

          gl.bindBuffer(gl.ARRAY_BUFFER, this.gridMajorBuf);
          gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
          gl.uniform4fv(
            this.lineLoc.uColor,
            isLight ? [0.46, 0.52, 0.58, 0.72] : [0.36, 0.49, 0.56, 0.65]
          );
          gl.drawArrays(gl.LINES, 0, this.gridMajorCount);
        }

        if (this.showAxes) {
          gl.bindBuffer(gl.ARRAY_BUFFER, this.axesBufs.x);
          gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
          gl.uniform4fv(this.lineLoc.uColor, [0.95, 0.27, 0.27, 0.95]);
          gl.drawArrays(gl.LINES, 0, 2);

          gl.bindBuffer(gl.ARRAY_BUFFER, this.axesBufs.y);
          gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
          gl.uniform4fv(this.lineLoc.uColor, [0.20, 0.80, 0.35, 0.95]);
          gl.drawArrays(gl.LINES, 0, 2);

          gl.bindBuffer(gl.ARRAY_BUFFER, this.axesBufs.zPos);
          gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
          gl.uniform4fv(this.lineLoc.uColor, [0.23, 0.52, 0.98, 0.95]);
          gl.drawArrays(gl.LINES, 0, 2);

          // Front (-Z) indicator arrow
          gl.bindBuffer(gl.ARRAY_BUFFER, this.axesBufs.zNeg);
          gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
          gl.uniform4fv(this.lineLoc.uColor, [0.20, 0.82, 0.96, 0.9]);
          gl.drawArrays(gl.LINES, 0, 6);
        }
      }

      // 2. Textured unlit model
      if (this.vertexCount > 0) {
        if (this.showWireframe) {
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(1.0, 1.0);
        }

        gl.useProgram(this.texProgram);
        gl.uniformMatrix4fv(this.texLoc.uProjectionMatrix, false, this.viewProjMat);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texture);
        gl.uniform1i(this.texLoc.uSampler, 0);
        gl.uniform1f(this.texLoc.uAlphaCutout, this.alphaBlend ? 1.0 : 0.0);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
        gl.vertexAttribPointer(this.texLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
        gl.enableVertexAttribArray(this.texLoc.aPosition);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
        gl.vertexAttribPointer(this.texLoc.aUV, 2, gl.FLOAT, false, 0, 0);
        gl.enableVertexAttribArray(this.texLoc.aUV);

        const hasHighlight = !this.isThumbnail && this.highlightedRanges.length > 0;
        if (hasHighlight && this.dimUnselected) {
          gl.uniform4fv(this.texLoc.uColor, [0.45, 0.48, 0.54, 1.0]);
        } else {
          gl.uniform4fv(this.texLoc.uColor, [1.0, 1.0, 1.0, 1.0]);
        }
        gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount);

        // Selected groups: full brightness + crisp blue highlight tint
        if (hasHighlight) {
          for (const range of this.highlightedRanges) {
            const first = range.startTri * 3;
            const count = range.countTri * 3;
            if (count <= 0) continue;

            if (this.dimUnselected) {
              gl.uniform4fv(this.texLoc.uColor, [1.0, 1.0, 1.0, 1.0]);
              gl.drawArrays(gl.TRIANGLES, first, count);
            }

            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.uniform4fv(this.texLoc.uColor, [0.22, 0.62, 1.0, 0.34]);
            gl.drawArrays(gl.TRIANGLES, first, count);
          }
          if (!this.alphaBlend) {
            gl.disable(gl.BLEND);
          }
        }

        gl.disable(gl.POLYGON_OFFSET_FILL);
      }

      // 3. Wireframe overlay
      if (!this.isThumbnail && this.showWireframe && this.wireVertexCount > 0) {
        gl.useProgram(this.lineProgram);
        gl.uniformMatrix4fv(this.lineLoc.uProjectionMatrix, false, this.viewProjMat);
        if (this.texLoc.aUV >= 0) gl.disableVertexAttribArray(this.texLoc.aUV);
        gl.enableVertexAttribArray(this.lineLoc.aPosition);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.wireBuf);
        gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        const wireCol = this.bgPreset === "light" ? [0.08, 0.12, 0.18, 0.55] : [0.92, 0.96, 1.0, 0.42];
        gl.uniform4fv(this.lineLoc.uColor, wireCol);
        gl.drawArrays(gl.LINES, 0, this.wireVertexCount);
      }

      // 4. Locator crosshair markers (for selected bone)
      if (!this.isThumbnail && this.locators.length > 0) {
        const verts = [];
        const s = 1.6;
        for (const loc of this.locators) {
          const p = this.toDisplayPoint(loc.position);
          verts.push(p[0] - s, p[1], p[2], p[0] + s, p[1], p[2]);
          verts.push(p[0], p[1] - s, p[2], p[0], p[1] + s, p[2]);
          verts.push(p[0], p[1], p[2] - s, p[0], p[1], p[2] + s);
        }
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(this.lineProgram);
        gl.uniformMatrix4fv(this.lineLoc.uProjectionMatrix, false, this.viewProjMat);
        if (this.texLoc.aUV >= 0) gl.disableVertexAttribArray(this.texLoc.aUV);
        gl.enableVertexAttribArray(this.lineLoc.aPosition);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.locatorBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
        gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
        gl.uniform4fv(this.lineLoc.uColor, [1.0, 0.80, 0.18, 0.98]);
        gl.drawArrays(gl.LINES, 0, verts.length / 3);
        gl.enable(gl.DEPTH_TEST);
      }
    }

    renderThumbnail(model, img) {
      this.setModel(model);
      this.setTexture(img);
      this.yaw = 0.45;
      this.pitch = 0.2;
      this.fitToBounds(model ? model.bounds : null);
      this.distance *= 0.92;
      this.updateCameraMatrices();
      this.render();
      return this.canvas.toDataURL("image/png");
    }
  }

  global.Renderer = Renderer;
})(window);
