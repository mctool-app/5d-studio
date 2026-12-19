(function (global) {
  "use strict";

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeBoneKey(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[\s_\-.\/]+/g, "");
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function roundCoord(val) {
    if (!Number.isFinite(val)) return 0;
    return Math.round(val * 1000) / 1000;
  }

  function cloneBones(bones) {
    return (bones || []).map((b) => {
      const copy = {
        name: b.name,
        pivot: [
          Number(b.pivot && b.pivot[0]) || 0,
          Number(b.pivot && b.pivot[1]) || 0,
          Number(b.pivot && b.pivot[2]) || 0
        ],
        groups: Array.isArray(b.groups) ? b.groups.map((g) => [g[0], g[1]]) : []
      };
      if (b.parent) copy.parent = b.parent;
      if (b.locators && typeof b.locators === "object") {
        copy.locators = {};
        for (const [k, v] of Object.entries(b.locators)) {
          if (Array.isArray(v)) {
            copy.locators[k] = [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
          }
        }
      }
      return copy;
    });
  }

  function sanitizeFilename(name, fallback) {
    const cleaned = String(name || "")
      .trim()
      .replace(/[\\/:*?"<>|]+/g, "_")
      .replace(/\s+/g, "_");
    return cleaned || fallback;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // ---------------- ToastManager ----------------
  class ToastManager {
    constructor(container) {
      this.container = container;
    }

    show(message, type, durationMs) {
      const kind = type || "info";
      const dur = durationMs == null ? (kind === "error" ? 6000 : 3600) : durationMs;
      const el = document.createElement("div");
      el.className = `toast toast-${kind}`;

      const msgSpan = document.createElement("span");
      msgSpan.className = "toast-msg";
      msgSpan.textContent = message;

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "toast-close";
      closeBtn.setAttribute("aria-label", "閉じる");
      closeBtn.textContent = "×";

      const remove = () => {
        if (!el.parentNode) return;
        el.classList.add("toast-leave");
        setTimeout(() => el.remove(), 180);
      };
      closeBtn.addEventListener("click", remove);

      el.appendChild(msgSpan);
      el.appendChild(closeBtn);
      this.container.appendChild(el);

      if (dur > 0) {
        setTimeout(remove, dur);
      }
    }

    info(msg) { this.show(msg, "info"); }
    success(msg) { this.show(msg, "success"); }
    warn(msg) { this.show(msg, "warn", 4800); }
    error(msg) { this.show(msg, "error", 6500); }
  }

  // ---------------- ConfirmDialog ----------------
  class ConfirmDialog {
    constructor() {
      this.overlay = document.getElementById("confirmModal");
      this.titleEl = document.getElementById("confirmTitle");
      this.bodyEl = document.getElementById("confirmMessage");
      this.okBtn = document.getElementById("confirmOkBtn");
      this.cancelBtn = document.getElementById("confirmCancelBtn");
      this.resolver = null;

      this.okBtn.addEventListener("click", () => this.finish(true));
      this.cancelBtn.addEventListener("click", () => this.finish(false));
      this.overlay.addEventListener("click", (ev) => {
        if (ev.target === this.overlay) this.finish(false);
      });
    }

    open(title, message, okLabel, isDanger) {
      this.titleEl.textContent = title;
      this.bodyEl.textContent = message;
      this.okBtn.textContent = okLabel || "OK";
      this.okBtn.classList.toggle("btn-danger", !!isDanger);
      this.okBtn.classList.toggle("btn-primary", !isDanger);
      this.overlay.classList.remove("hidden");
      return new Promise((resolve) => {
        this.resolver = resolve;
      });
    }

    finish(result) {
      this.overlay.classList.add("hidden");
      if (this.resolver) {
        const fn = this.resolver;
        this.resolver = null;
        fn(result);
      }
    }
  }

  // ---------------- Skin Data Model ----------------
  class Skin {
    constructor(data) {
      const d = data || {};
      this.id = d.id || DefaultAssets.generateUUID();
      this.name = d.name || "Skin #0";
      this.geometryName = d.geometryName || "geometry.n0";
      this.textureName = d.textureName || "skin_0.png";
      this.type = d.type === "paid" ? "paid" : "free";
      this.modelStr = typeof d.modelStr === "string" ? d.modelStr : null;
      this.modelScale = Number.isFinite(d.modelScale) && d.modelScale > 0 ? d.modelScale : 1;
      this.imageUrl = typeof d.imageUrl === "string" && d.imageUrl.length > 0 ? d.imageUrl : null;
      this.bones = Array.isArray(d.bones) && d.bones.length > 0
        ? cloneBones(d.bones)
        : DefaultAssets.createDefaultBones();

      this.model = null;
      this.image = null;
      this.thumbnailUrl = null;
      this.isDefaultImage = false;
      this.parseModel();
    }

    parseModel() {
      if (!this.modelStr) {
        this.model = null;
        this.sanitizeBoneGroups();
        return;
      }
      this.model = ObjModel.parse(this.modelStr, { scale: this.modelScale });
      this.sanitizeBoneGroups();
    }

    setModelString(str, scale, autoMapBones) {
      this.modelStr = str;
      if (Number.isFinite(scale) && scale > 0) this.modelScale = scale;
      this.model = str ? ObjModel.parse(str, { scale: this.modelScale }) : null;
      if (autoMapBones && this.model) {
        return this.autoAssignGroupsToBones();
      }
      this.sanitizeBoneGroups();
      return { matched: 0, fallback: 0 };
    }

    setModelScale(scale) {
      const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
      if (s === this.modelScale) return;
      this.modelScale = s;
      this.parseModel();
    }

    getBoneByName(name) {
      return this.bones.find((b) => b.name === name) || null;
    }

    getFallbackBone() {
      return this.getBoneByName("body") || this.bones[0] || null;
    }

    sanitizeBoneGroups() {
      if (!this.bones.length) {
        this.bones = DefaultAssets.createDefaultBones();
      }
      if (!this.model) {
        for (const bone of this.bones) {
          bone.groups = [];
        }
        return;
      }
      const seen = new Set();
      for (const bone of this.bones) {
        if (!Array.isArray(bone.groups)) {
          bone.groups = [];
          continue;
        }
        const valid = [];
        for (const ref of bone.groups) {
          if (!Array.isArray(ref) || ref.length < 2) continue;
          const oi = ref[0];
          const gi = ref[1];
          const obj = this.model.objects[oi];
          if (!obj || !obj.groups[gi]) continue;
          const key = `${oi}:${gi}`;
          if (seen.has(key)) continue;
          seen.add(key);
          valid.push([oi, gi]);
        }
        bone.groups = valid;
      }

      const fallback = this.getFallbackBone();
      for (let oi = 0; oi < this.model.objects.length; oi++) {
        const obj = this.model.objects[oi];
        for (let gi = 0; gi < obj.groups.length; gi++) {
          const key = `${oi}:${gi}`;
          if (!seen.has(key) && fallback) {
            fallback.groups.push([oi, gi]);
            seen.add(key);
          }
        }
      }
    }

    autoAssignGroupsToBones() {
      for (const bone of this.bones) {
        bone.groups = [];
      }
      if (!this.model) return { matched: 0, fallback: 0 };

      const boneMap = new Map();
      for (const bone of this.bones) {
        boneMap.set(normalizeBoneKey(bone.name), bone);
      }

      const fallbackBone = this.getFallbackBone();
      let matched = 0;
      let fallback = 0;

      for (let oi = 0; oi < this.model.objects.length; oi++) {
        const obj = this.model.objects[oi];
        const objKey = normalizeBoneKey(obj.name);
        for (let gi = 0; gi < obj.groups.length; gi++) {
          const grp = obj.groups[gi];
          const grpKey = grp.name ? normalizeBoneKey(grp.name) : "";
          const target = (grpKey && boneMap.get(grpKey)) || boneMap.get(objKey) || null;
          if (target) {
            target.groups.push([oi, gi]);
            matched++;
          } else if (fallbackBone) {
            fallbackBone.groups.push([oi, gi]);
            fallback++;
          }
        }
      }

      return { matched, fallback };
    }

    findBoneForGroup(objIdx, grpIdx) {
      for (const bone of this.bones) {
        for (const ref of bone.groups) {
          if (ref[0] === objIdx && ref[1] === grpIdx) return bone;
        }
      }
      return null;
    }

    assignGroupsToBone(groupRefs, targetBoneName) {
      const target = this.getBoneByName(targetBoneName);
      if (!target) return false;
      const moveKeys = new Set(groupRefs.map((r) => `${r[0]}:${r[1]}`));
      if (moveKeys.size === 0) return false;

      for (const bone of this.bones) {
        bone.groups = bone.groups.filter((r) => !moveKeys.has(`${r[0]}:${r[1]}`));
      }
      for (const r of groupRefs) {
        if (this.model && this.model.objects[r[0]] && this.model.objects[r[0]].groups[r[1]]) {
          target.groups.push([r[0], r[1]]);
        }
      }
      return true;
    }

    isDescendantBone(candidateName, ancestorName) {
      const visited = new Set();
      let curr = this.getBoneByName(candidateName);
      while (curr && curr.parent && !visited.has(curr.name)) {
        visited.add(curr.name);
        if (curr.parent === ancestorName) return true;
        curr = this.getBoneByName(curr.parent);
      }
      return false;
    }

    async loadImageElement(defaultTexUrl) {
      const src = this.imageUrl || defaultTexUrl;
      this.isDefaultImage = !this.imageUrl;
      try {
        this.image = await DefaultAssets.loadImage(src);
      } catch (e) {
        this.image = await DefaultAssets.loadImage(defaultTexUrl);
        this.isDefaultImage = true;
      }
      return this.image;
    }

    serialize() {
      return {
        id: this.id,
        name: this.name,
        geometryName: this.geometryName,
        textureName: this.textureName,
        type: this.type,
        modelStr: this.modelStr,
        modelScale: this.modelScale,
        imageUrl: this.imageUrl,
        bones: cloneBones(this.bones)
      };
    }

    buildGeometryBones(options) {
      const opts = options || {};
      const flipX = opts.flipX !== false;
      const flipLocatorX = !!opts.flipLocatorX;
      const quadWorkaround = opts.quadWorkaround !== false;
      const flipWinding = !!opts.flipWinding;

      const outBones = [];
      for (const bone of this.bones) {
        const entry = {
          name: bone.name,
          pivot: flipX
            ? [-roundCoord(bone.pivot[0]), roundCoord(bone.pivot[1]), roundCoord(bone.pivot[2])]
            : [roundCoord(bone.pivot[0]), roundCoord(bone.pivot[1]), roundCoord(bone.pivot[2])]
        };
        if (bone.parent) entry.parent = bone.parent;
        if (bone.locators && Object.keys(bone.locators).length > 0) {
          entry.locators = {};
          for (const [k, v] of Object.entries(bone.locators)) {
            entry.locators[k] = flipLocatorX
              ? [-roundCoord(v[0]), roundCoord(v[1]), roundCoord(v[2])]
              : [roundCoord(v[0]), roundCoord(v[1]), roundCoord(v[2])];
          }
        }
        if (this.model && bone.groups.length > 0) {
          const indices = [];
          for (const ref of bone.groups) {
            const obj = this.model.objects[ref[0]];
            if (!obj) continue;
            const grp = obj.groups[ref[1]];
            if (!grp) continue;
            this.model.getMinecraftIndices(indices, grp.start, grp.end, {
              quadWorkaround,
              flipWinding
            });
          }
          if (indices.length > 0) {
            const pm = this.model.exportPolyMesh(indices, { flipX });
            if (pm) entry.poly_mesh = pm;
          }
        }
        outBones.push(entry);
      }
      return outBones;
    }
  }

  // ---------------- Point3DMover (No snapping, exact ray-axis drag) ----------------
  class Point3DMover {
    constructor(viewportEl, renderer, callbacks) {
      this.viewportEl = viewportEl;
      this.renderer = renderer;
      this.callbacks = callbacks || {};
      this.point = null;
      this.visible = false;

      this.root = document.createElement("div");
      this.root.className = "gizmo-root hidden";

      this.originDot = document.createElement("div");
      this.originDot.className = "gizmo-origin";
      this.root.appendChild(this.originDot);

      this.arrows = [];
      const defs = [
        { axis: 0, label: "X", cls: "gizmo-x", dir: vec3.fromValues(1, 0, 0) },
        { axis: 1, label: "Y", cls: "gizmo-y", dir: vec3.fromValues(0, 1, 0) },
        { axis: 2, label: "Z", cls: "gizmo-z", dir: vec3.fromValues(0, 0, 1) }
      ];

      this.dragState = null;

      for (const def of defs) {
        const line = document.createElement("div");
        line.className = `gizmo-axis ${def.cls}`;
        const shaft = document.createElement("div");
        shaft.className = "gizmo-shaft";
        const handle = document.createElement("div");
        handle.className = "gizmo-handle";
        handle.textContent = def.label;
        handle.title = `${def.label}軸方向にドラッグ移動`;

        handle.addEventListener("pointerdown", (ev) => this.startDrag(ev, def.axis, handle));
        handle.addEventListener("pointermove", (ev) => this.moveDrag(ev));
        handle.addEventListener("pointerup", (ev) => this.endDrag(ev));
        handle.addEventListener("pointercancel", (ev) => this.endDrag(ev));

        line.appendChild(shaft);
        line.appendChild(handle);
        this.root.appendChild(line);
        this.arrows.push({ def, line, shaft, handle });
      }

      this.viewportEl.appendChild(this.root);
    }

    getScreenRay(clientX, clientY) {
      const rect = this.renderer.canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const near = this.renderer.screenToScene([x, y, -1]);
      const far = this.renderer.screenToScene([x, y, 1]);
      const dir = vec3.sub(vec3.create(), far, near);
      vec3.normalize(dir, dir);
      return { origin: near, dir };
    }

    projectCursorOnAxis(clientX, clientY, anchorDisplay, axisNo) {
      const ray = this.getScreenRay(clientX, clientY);
      const axisDir = vec3.create();
      axisDir[axisNo] = 1;
      const w0 = vec3.sub(vec3.create(), anchorDisplay, ray.origin);
      const b = vec3.dot(axisDir, ray.dir);
      const c = vec3.dot(ray.dir, ray.dir);
      const d = vec3.dot(axisDir, w0);
      const e = vec3.dot(ray.dir, w0);
      const denom = c - b * b;
      if (denom < 1e-4) return null;
      return (b * e - c * d) / denom;
    }

    startDrag(ev, axisNo, handleEl) {
      if (!this.point) return;
      ev.preventDefault();
      ev.stopPropagation();
      handleEl.setPointerCapture(ev.pointerId);

      const startDisplay = this.renderer.toDisplayPoint(this.point);
      const s0 = this.projectCursorOnAxis(ev.clientX, ev.clientY, startDisplay, axisNo);
      if (s0 === null) return;

      this.dragState = {
        pointerId: ev.pointerId,
        handleEl,
        axisNo,
        startPoint: [this.point[0], this.point[1], this.point[2]],
        startDisplay,
        s0,
        moved: false
      };
      if (this.callbacks.onDragStart) this.callbacks.onDragStart();
    }

    moveDrag(ev) {
      const st = this.dragState;
      if (!st || ev.pointerId !== st.pointerId || !this.point) return;
      ev.preventDefault();
      ev.stopPropagation();

      const s = this.projectCursorOnAxis(ev.clientX, ev.clientY, st.startDisplay, st.axisNo);
      if (s === null) return;

      const deltaDisplay = s - st.s0;
      const sign = st.axisNo === 0 && this.renderer.previewFlipX ? -1 : 1;
      const nextVal = roundCoord(st.startPoint[st.axisNo] + deltaDisplay * sign);
      if (nextVal !== this.point[st.axisNo]) {
        st.moved = true;
        this.point[st.axisNo] = nextVal;
        if (this.callbacks.onChange) this.callbacks.onChange(this.point);
        this.updatePositions();
      }
    }

    endDrag(ev) {
      const st = this.dragState;
      if (!st || ev.pointerId !== st.pointerId) return;
      ev.stopPropagation();
      try {
        if (st.handleEl.hasPointerCapture(ev.pointerId)) {
          st.handleEl.releasePointerCapture(ev.pointerId);
        }
      } catch (e) {}
      const moved = st.moved;
      this.dragState = null;
      if (this.callbacks.onDragEnd) this.callbacks.onDragEnd(moved);
    }

    setPoint(point) {
      this.point = point;
      this.visible = !!point;
      this.updatePositions();
    }

    updatePositions() {
      if (!this.visible || !this.point) {
        this.root.classList.add("hidden");
        return;
      }

      const displayPt = this.renderer.toDisplayPoint(this.point);
      const originScreen = this.renderer.sceneToScreen(displayPt);
      if (originScreen[3] <= 0.01) {
        this.root.classList.add("hidden");
        return;
      }
      this.root.classList.remove("hidden");

      const rect = this.renderer.canvas.getBoundingClientRect();
      const ox = originScreen[0] + (rect.left - this.viewportEl.getBoundingClientRect().left);
      const oy = originScreen[1] + (rect.top - this.viewportEl.getBoundingClientRect().top);

      this.originDot.style.left = `${ox}px`;
      this.originDot.style.top = `${oy}px`;

      const worldLen = Math.max(4, Math.min(18, this.renderer.distance * 0.14));
      for (const arrow of this.arrows) {
        const sign = arrow.def.axis === 0 && this.renderer.previewFlipX ? -1 : 1;
        const tipWorld = [
          displayPt[0] + arrow.def.dir[0] * worldLen * sign,
          displayPt[1] + arrow.def.dir[1] * worldLen,
          displayPt[2] + arrow.def.dir[2] * worldLen
        ];
        const tipScreen = this.renderer.sceneToScreen(tipWorld);
        if (tipScreen[3] <= 0.01) {
          arrow.line.style.display = "none";
          continue;
        }
        arrow.line.style.display = "";
        const dx = tipScreen[0] - originScreen[0];
        const dy = tipScreen[1] - originScreen[1];
        let len = Math.hypot(dx, dy);
        if (len < 12) len = 12;
        if (len > 92) len = 92;
        const angle = Math.atan2(dy, dx);

        arrow.line.style.left = `${ox}px`;
        arrow.line.style.top = `${oy}px`;
        arrow.line.style.width = `${len}px`;
        arrow.line.style.transform = `rotate(${angle}rad)`;
        arrow.handle.style.transform = `translate(-50%, -50%) rotate(${-angle}rad)`;
      }
    }
  }

  // ---------------- HistoryManager ----------------
  class HistoryManager {
    constructor(maxEntries) {
      this.maxEntries = maxEntries || 50;
      this.undoStack = [];
      this.redoStack = [];
      this.onChange = null;
    }

    push(snapshot) {
      this.undoStack.push(snapshot);
      if (this.undoStack.length > this.maxEntries) {
        this.undoStack.shift();
      }
      this.redoStack.length = 0;
      if (this.onChange) this.onChange();
    }

    canUndo() { return this.undoStack.length > 0; }
    canRedo() { return this.redoStack.length > 0; }

    undo(currentSnapshot) {
      if (!this.canUndo()) return null;
      this.redoStack.push(currentSnapshot);
      const prev = this.undoStack.pop();
      if (this.onChange) this.onChange();
      return prev;
    }

    redo(currentSnapshot) {
      if (!this.canRedo()) return null;
      this.undoStack.push(currentSnapshot);
      const next = this.redoStack.pop();
      if (this.onChange) this.onChange();
      return next;
    }

    clear() {
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      if (this.onChange) this.onChange();
    }
  }

  // ---------------- Main Application ----------------
  class SkinStudioApp {
    constructor() {
      this.toast = new ToastManager(document.getElementById("toastContainer"));
      this.confirmDialog = new ConfirmDialog();
      this.history = new HistoryManager(50);

      this.defaultTexUrl = DefaultAssets.generateDefaultTextureDataUrl();
      this.defaultObjStr = DefaultAssets.generateDefaultObj();

      this.meta = {
        packName: "Custom Skin Pack",
        packDescription: "Created with Skin Studio",
        packVersion: [1, 0, 0],
        headerUuid: DefaultAssets.generateUUID(),
        moduleUuid: DefaultAssets.generateUUID(),
        serializeName: "custom_skin_pack",
        localizationName: "Custom Skin Pack",
        geometryVersion: "1.8.0",
        quadWorkaround: true,
        flipXOnExport: true,
        flipWindingOnExport: false,
        flipLocatorXOnExport: false,
        exportFormat: "mcpack",
        exportFilename: "custom-skinpack",
        compression: "deflate"
      };

      this.settings = {
        bgPreset: "dark",
        showGrid: true,
        showAxes: true,
        showWireframe: false,
        alphaBlend: true,
        backfaceCull: false,
        dimUnselected: true,
        previewFlipX: false,
        textureZoom: "fit"
      };

      this.skins = [];
      this.activeSkinIndex = 0;
      this.selectedBoneName = null;
      this.selectedGroups = []; // Array of [objIdx, grpIdx]
      this.lastClickedGroupKey = null;
      this.visibleGroupKeys = [];
      this.collapsedBones = new Set();
      this.groupSearch = "";
      this.dragSkinIndex = null;
      this.pendingDragSnapshot = null;
      this.saveTimer = null;

      // Renderers
      this.canvas = document.getElementById("glCanvas");
      this.viewportEl = document.getElementById("viewport");
      this.renderer = new Renderer(this.canvas, { isThumbnail: false });
      this.thumbCanvas = document.createElement("canvas");
      this.thumbCanvas.width = 72;
      this.thumbCanvas.height = 72;
      this.thumbRenderer = new Renderer(this.thumbCanvas, { isThumbnail: true });

      this.gizmo = new Point3DMover(this.viewportEl, this.renderer, {
        onDragStart: () => {
          this.pendingDragSnapshot = this.captureSnapshot();
        },
        onChange: (pt) => {
          const bone = this.getSelectedBone();
          if (bone) {
            bone.pivot[0] = roundCoord(pt[0]);
            bone.pivot[1] = roundCoord(pt[1]);
            bone.pivot[2] = roundCoord(pt[2]);
            this.syncPivotInputs(bone.pivot);
          }
          this.renderer.render();
        },
        onEndDrag: (moved) => {
          if (moved && this.pendingDragSnapshot) {
            this.history.push(this.pendingDragSnapshot);
            this.scheduleSave();
          }
          this.pendingDragSnapshot = null;
        }
      });

      this.renderer.onViewChange = () => {
        this.requestRender();
      };

      this.rafId = null;
      this.bindDomEvents();
      this.bindShortcuts();
      this.bindDragAndDrop();

      this.history.onChange = () => this.updateUndoRedoButtons();
    }

    async init() {
      const saved = await StudioStorage.loadState();
      if (saved && Array.isArray(saved.skins) && saved.skins.length > 0) {
        if (saved.meta) this.meta = Object.assign({}, this.meta, saved.meta);
        if (saved.settings) this.settings = Object.assign({}, this.settings, saved.settings);
        this.skins = saved.skins.map((s) => new Skin(s));
        this.activeSkinIndex = Math.max(0, Math.min(this.skins.length - 1, saved.activeSkinIndex || 0));
        this.toast.info("保存済みプロジェクトを復元しました。");
      } else {
        this.createInitialDefaultSkin();
      }

      this.applySettingsToRenderer();
      this.updateViewToolbarUI();
      this.updateLegacyBanner();
      this.updateUndoRedoButtons();

      for (const skin of this.skins) {
        await skin.loadImageElement(this.defaultTexUrl);
        this.updateSkinThumbnail(skin);
      }

      this.renderSkinList();
      this.activateSkin(this.activeSkinIndex, true);

      window.addEventListener("resize", () => this.requestRender());
      if (typeof ResizeObserver === "function") {
        const ro = new ResizeObserver(() => this.requestRender());
        ro.observe(this.viewportEl);
      }
      this.requestRender();
    }

    createInitialDefaultSkin() {
      const skin = new Skin({
        name: "Default Steve",
        geometryName: "geometry.n0",
        textureName: "skin_0.png",
        type: "free",
        modelStr: this.defaultObjStr,
        modelScale: 1,
        imageUrl: null,
        bones: DefaultAssets.createDefaultBones()
      });
      skin.autoAssignGroupsToBones();
      this.skins = [skin];
      this.activeSkinIndex = 0;
    }

    getActiveSkin() {
      return this.skins[this.activeSkinIndex] || null;
    }

    getSelectedBone() {
      const skin = this.getActiveSkin();
      if (!skin || !this.selectedBoneName) return null;
      return skin.getBoneByName(this.selectedBoneName);
    }

    captureSnapshot() {
      return {
        meta: JSON.parse(JSON.stringify(this.meta)),
        skins: this.skins.map((s) => s.serialize()),
        activeSkinIndex: this.activeSkinIndex,
        selectedBoneName: this.selectedBoneName,
        selectedGroups: this.selectedGroups.map((g) => [g[0], g[1]])
      };
    }

    pushHistory() {
      this.history.push(this.captureSnapshot());
    }

    async applySnapshot(snap) {
      if (!snap) return;
      this.meta = JSON.parse(JSON.stringify(snap.meta));
      this.skins = snap.skins.map((s) => new Skin(s));
      this.activeSkinIndex = Math.max(0, Math.min(this.skins.length - 1, snap.activeSkinIndex || 0));
      this.selectedBoneName = snap.selectedBoneName || null;
      this.selectedGroups = Array.isArray(snap.selectedGroups) ? snap.selectedGroups : [];

      for (const skin of this.skins) {
        await skin.loadImageElement(this.defaultTexUrl);
        this.updateSkinThumbnail(skin);
      }

      this.renderSkinList();
      this.activateSkin(this.activeSkinIndex, false);
      this.scheduleSave();
    }

    async undo() {
      const prev = this.history.undo(this.captureSnapshot());
      if (prev) {
        await this.applySnapshot(prev);
        this.toast.info("元に戻しました。");
      }
    }

    async redo() {
      const next = this.history.redo(this.captureSnapshot());
      if (next) {
        await this.applySnapshot(next);
        this.toast.info("やり直しました。");
      }
    }

    updateUndoRedoButtons() {
      const u = document.getElementById("undoBtn");
      const r = document.getElementById("redoBtn");
      if (u) u.disabled = !this.history.canUndo();
      if (r) r.disabled = !this.history.canRedo();
    }

    scheduleSave() {
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(async () => {
        const res = await StudioStorage.saveState({
          meta: this.meta,
          settings: this.settings,
          skins: this.skins.map((s) => s.serialize()),
          activeSkinIndex: this.activeSkinIndex,
          updatedAt: Date.now()
        });
        if (!res.ok) {
          this.toast.warn("ブラウザ保存(IndexedDB)に失敗しました: " + (res.error || ""));
        }
      }, 500);
    }

    updateLegacyBanner() {
      const el = document.getElementById("legacyMigrateBox");
      if (!el) return;
      if (StudioStorage.hasLegacyLocalStorage()) {
        el.classList.remove("hidden");
      } else {
        el.classList.add("hidden");
      }
    }

    async migrateLegacyStorage() {
      const legacy = StudioStorage.readLegacyLocalStorage();
      if (!legacy.length) {
        this.toast.warn("旧localStorageデータが見つかりませんでした。");
        return;
      }
      const ok = await this.confirmDialog.open(
        "旧データの読み込み",
        `ブラウザのlocalStorageに ${legacy.length} 件のスキンが見つかりました。現在のリストに追加しますか？`,
        "追加する",
        false
      );
      if (!ok) return;
      this.pushHistory();
      for (const item of legacy) {
        const skin = new Skin(item);
        await skin.loadImageElement(this.defaultTexUrl);
        this.updateSkinThumbnail(skin);
        this.skins.push(skin);
      }
      this.activeSkinIndex = this.skins.length - 1;
      this.renderSkinList();
      this.activateSkin(this.activeSkinIndex, true);
      this.scheduleSave();
      this.toast.success(`${legacy.length} 件の旧スキンを読み込みました。`);
    }

    requestRender() {
      if (this.rafId !== null) return;
      this.rafId = requestAnimationFrame(() => {
        this.rafId = null;
        this.renderer.render();
        this.gizmo.updatePositions();
      });
    }

    applySettingsToRenderer() {
      this.renderer.bgPreset = this.settings.bgPreset;
      this.renderer.showGrid = !!this.settings.showGrid;
      this.renderer.showAxes = !!this.settings.showAxes;
      this.renderer.showWireframe = !!this.settings.showWireframe;
      this.renderer.alphaBlend = !!this.settings.alphaBlend;
      this.renderer.backfaceCull = !!this.settings.backfaceCull;
      this.renderer.dimUnselected = !!this.settings.dimUnselected;
      this.renderer.previewFlipX = !!this.settings.previewFlipX;
      this.thumbRenderer.alphaBlend = true;
      this.thumbRenderer.previewFlipX = !!this.settings.previewFlipX;
      this.renderer.rebuildModelBuffers();
      this.requestRender();
    }

    updateViewToolbarUI() {
      document.querySelectorAll("[data-bg]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.bg === this.settings.bgPreset);
      });
      const toggles = {
        toggleGrid: "showGrid",
        toggleAxes: "showAxes",
        toggleWireframe: "showWireframe",
        toggleAlpha: "alphaBlend",
        toggleCull: "backfaceCull",
        toggleDim: "dimUnselected",
        togglePreviewFlipX: "previewFlipX"
      };
      for (const [id, key] of Object.entries(toggles)) {
        const el = document.getElementById(id);
        if (el) el.classList.toggle("active", !!this.settings[key]);
      }

      // Sync Settings tab checkboxes
      const map = {
        cfgFlipXExport: this.meta.flipXOnExport,
        cfgFlipLocatorX: this.meta.flipLocatorXOnExport,
        cfgFlipWinding: this.meta.flipWindingOnExport,
        cfgPreviewFlipX: this.settings.previewFlipX
      };
      for (const [id, val] of Object.entries(map)) {
        const cb = document.getElementById(id);
        if (cb) cb.checked = !!val;
      }
      const skin = this.getActiveSkin();
      const scaleInput = document.getElementById("cfgModelScale");
      if (scaleInput && skin) scaleInput.value = String(skin.modelScale);
    }

    updateSkinThumbnail(skin) {
      if (!skin) return;
      try {
        skin.thumbnailUrl = this.thumbRenderer.renderThumbnail(skin.model, skin.image);
      } catch (e) {
        skin.thumbnailUrl = null;
      }
    }

    renderSkinList() {
      const container = document.getElementById("skinList");
      container.innerHTML = "";

      this.skins.forEach((skin, idx) => {
        const item = document.createElement("div");
        item.className = "skin-thumb" + (idx === this.activeSkinIndex ? " selected" : "");
        item.draggable = true;
        item.title = `${skin.name} (${skin.geometryName})`;

        if (skin.thumbnailUrl) {
          const img = document.createElement("img");
          img.src = skin.thumbnailUrl;
          img.alt = skin.name;
          item.appendChild(img);
        } else {
          const ph = document.createElement("div");
          ph.className = "skin-thumb-empty";
          ph.textContent = "No 3D";
          item.appendChild(ph);
        }

        const label = document.createElement("span");
        label.className = "skin-thumb-label";
        label.textContent = skin.name;
        item.appendChild(label);

        const badge = document.createElement("span");
        badge.className = "skin-thumb-idx";
        badge.textContent = `#${idx}`;
        item.appendChild(badge);

        item.addEventListener("click", () => {
          this.activateSkin(idx, false);
        });

        item.addEventListener("dragstart", (ev) => {
          this.dragSkinIndex = idx;
          item.classList.add("dragging");
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = "move";
            ev.dataTransfer.setData("text/plain", String(idx));
          }
        });
        item.addEventListener("dragend", () => {
          this.dragSkinIndex = null;
          item.classList.remove("dragging");
          container.querySelectorAll(".skin-thumb").forEach((n) => n.classList.remove("drag-over"));
        });
        item.addEventListener("dragover", (ev) => {
          if (this.dragSkinIndex === null || this.dragSkinIndex === idx) return;
          ev.preventDefault();
          item.classList.add("drag-over");
        });
        item.addEventListener("dragleave", () => {
          item.classList.remove("drag-over");
        });
        item.addEventListener("drop", (ev) => {
          if (this.dragSkinIndex === null || this.dragSkinIndex === idx) return;
          ev.preventDefault();
          ev.stopPropagation();
          this.moveSkin(this.dragSkinIndex, idx);
          this.dragSkinIndex = null;
        });

        container.appendChild(item);
      });

      const moveLeft = document.getElementById("moveSkinLeftBtn");
      const moveRight = document.getElementById("moveSkinRightBtn");
      const delBtn = document.getElementById("deleteSkinBtn");
      if (moveLeft) moveLeft.disabled = this.activeSkinIndex <= 0;
      if (moveRight) moveRight.disabled = this.activeSkinIndex >= this.skins.length - 1;
      if (delBtn) delBtn.disabled = this.skins.length <= 1;
    }

    moveSkin(fromIdx, toIdx) {
      if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= this.skins.length || toIdx >= this.skins.length) return;
      this.pushHistory();
      const activeSkin = this.getActiveSkin();
      const [moved] = this.skins.splice(fromIdx, 1);
      this.skins.splice(toIdx, 0, moved);
      this.activeSkinIndex = this.skins.indexOf(activeSkin);
      this.renderSkinList();
      this.scheduleSave();
    }

    activateSkin(idx, fitCamera) {
      if (!this.skins.length) return;
      this.activeSkinIndex = Math.max(0, Math.min(this.skins.length - 1, idx));
      const skin = this.getActiveSkin();

      this.renderer.setModel(skin.model);
      this.renderer.setTexture(skin.image);

      // Keep selection if still valid
      if (!this.selectedBoneName || !skin.getBoneByName(this.selectedBoneName)) {
        this.selectedBoneName = skin.bones[0] ? skin.bones[0].name : null;
      }
      this.selectedGroups = this.selectedGroups.filter((r) => {
        return skin.model && skin.model.objects[r[0]] && skin.model.objects[r[0]].groups[r[1]];
      });

      if (fitCamera) {
        this.renderer.setCameraPreset("reset", skin.model ? skin.model.bounds : null);
      }

      this.syncStatsChip();
      this.renderSkinList();
      this.renderBoneTree();
      this.syncInspector();
      this.syncTextureViewer();
      this.syncViewportHighlights();
      this.updateViewToolbarUI();
      this.requestRender();
    }

    syncStatsChip() {
      const skin = this.getActiveSkin();
      const statsEl = document.getElementById("meshStats");
      if (!statsEl) return;
      if (!skin || !skin.model) {
        statsEl.textContent = "モデル未読み込み";
        return;
      }
      const tri = skin.model.getTriangleCount();
      const vert = skin.model.vertexData.length;
      statsEl.textContent = `頂点: ${vert} / 三角形: ${tri} / スケール: ${skin.modelScale}×`;
    }

    syncViewportHighlights() {
      const skin = this.getActiveSkin();
      const ranges = [];
      if (skin && skin.model) {
        for (const r of this.selectedGroups) {
          const obj = skin.model.objects[r[0]];
          const grp = obj ? obj.groups[r[1]] : null;
          if (grp) {
            ranges.push({
              startTri: grp.vertexStart,
              countTri: grp.vertexEnd - grp.vertexStart
            });
          }
        }
      }
      this.renderer.setHighlightedRanges(ranges);

      const bone = this.getSelectedBone();
      if (bone && bone.locators) {
        const locs = Object.entries(bone.locators).map(([name, pos]) => ({ name, position: pos }));
        this.renderer.setLocators(locs);
      } else {
        this.renderer.setLocators([]);
      }
      this.gizmo.setPoint(bone ? bone.pivot : null);
      this.requestRender();
    }

    renderBoneTree() {
      const container = document.getElementById("boneTree");
      const skin = this.getActiveSkin();
      container.innerHTML = "";
      this.visibleGroupKeys = [];

      if (!skin) return;

      const query = this.groupSearch.trim().toLowerCase();
      const byName = new Map(skin.bones.map((b) => [b.name, b]));
      const childrenMap = new Map();
      const roots = [];

      for (const b of skin.bones) {
        if (b.parent && byName.has(b.parent) && b.parent !== b.name) {
          if (!childrenMap.has(b.parent)) childrenMap.set(b.parent, []);
          childrenMap.get(b.parent).push(b);
        } else {
          roots.push(b);
        }
      }

      const selectedGroupSet = new Set(this.selectedGroups.map((r) => `${r[0]}:${r[1]}`));

      function groupLabel(objIdx, grpIdx) {
        if (!skin.model) return "";
        const obj = skin.model.objects[objIdx];
        if (!obj) return "";
        const grp = obj.groups[grpIdx];
        return grp ? grp.displayName : "";
      }

      const matchesMap = new Map();
      const hasMatchingDescendant = (bone, seen) => {
        if (matchesMap.has(bone.name)) return matchesMap.get(bone.name);
        if (seen.has(bone.name)) return false;
        seen.add(bone.name);

        let hit = !query || bone.name.toLowerCase().includes(query);
        if (!hit) {
          for (const ref of bone.groups) {
            if (groupLabel(ref[0], ref[1]).toLowerCase().includes(query)) {
              hit = true;
              break;
            }
          }
        }
        if (!hit) {
          const kids = childrenMap.get(bone.name) || [];
          for (const k of kids) {
            if (hasMatchingDescendant(k, seen)) {
              hit = true;
              break;
            }
          }
        }
        matchesMap.set(bone.name, hit);
        return hit;
      };

      const visited = new Set();
      const renderNode = (bone, depth) => {
        if (visited.has(bone.name)) return;
        visited.add(bone.name);
        if (!hasMatchingDescendant(bone, new Set())) return;

        const kids = childrenMap.get(bone.name) || [];
        const hasChildrenOrGroups = kids.length > 0 || bone.groups.length > 0;
        const isCollapsed = !query && this.collapsedBones.has(bone.name);

        const row = document.createElement("div");
        row.className = "tree-bone" + (this.selectedBoneName === bone.name ? " selected" : "");
        row.style.paddingLeft = `${8 + depth * 14}px`;

        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "tree-toggle" + (hasChildrenOrGroups ? "" : " invisible");
        toggle.textContent = isCollapsed ? "▸" : "▾";
        toggle.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (this.collapsedBones.has(bone.name)) this.collapsedBones.delete(bone.name);
          else this.collapsedBones.add(bone.name);
          this.renderBoneTree();
        });

        const icon = document.createElement("span");
        icon.className = "tree-bone-icon";
        icon.textContent = "◆";

        const nameEl = document.createElement("span");
        nameEl.className = "tree-bone-name";
        nameEl.textContent = bone.name;

        const countEl = document.createElement("span");
        countEl.className = "tree-badge" + (bone.groups.length > 0 ? " has-items" : "");
        countEl.textContent = String(bone.groups.length);

        row.appendChild(toggle);
        row.appendChild(icon);
        row.appendChild(nameEl);
        row.appendChild(countEl);

        row.addEventListener("click", () => {
          this.selectedBoneName = bone.name;
          this.selectedGroups = [];
          this.lastClickedGroupKey = null;
          this.renderBoneTree();
          this.syncInspector();
          this.syncViewportHighlights();
        });

        container.appendChild(row);

        if (!isCollapsed) {
          // Assigned groups under this bone
          for (const ref of bone.groups) {
            const label = groupLabel(ref[0], ref[1]);
            if (query && !label.toLowerCase().includes(query) && !bone.name.toLowerCase().includes(query)) {
              continue;
            }
            const key = `${ref[0]}:${ref[1]}`;
            this.visibleGroupKeys.push(key);

            const gRow = document.createElement("div");
            const isSel = selectedGroupSet.has(key);
            gRow.className = "tree-group" + (isSel ? " selected" : "");
            gRow.style.paddingLeft = `${24 + depth * 14}px`;

            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.className = "tree-group-cb";
            cb.checked = isSel;
            cb.addEventListener("click", (ev) => {
              ev.stopPropagation();
              this.handleGroupClick(ref[0], ref[1], bone.name, true, false);
            });

            const gIcon = document.createElement("span");
            gIcon.className = "tree-group-icon";
            gIcon.textContent = "▣";

            const gName = document.createElement("span");
            gName.className = "tree-group-name";
            gName.textContent = label || "(無名)";

            gRow.appendChild(cb);
            gRow.appendChild(gIcon);
            gRow.appendChild(gName);

            gRow.addEventListener("click", (ev) => {
              this.handleGroupClick(ref[0], ref[1], bone.name, ev.ctrlKey || ev.metaKey, ev.shiftKey);
            });

            container.appendChild(gRow);
          }

          // Child bones
          for (const kid of kids) {
            renderNode(kid, depth + 1);
          }
        }
      };

      for (const root of roots) {
        renderNode(root, 0);
      }
      // Safety net for any disconnected cycles
      for (const b of skin.bones) {
        if (!visited.has(b.name)) renderNode(b, 0);
      }

      if (!container.hasChildNodes()) {
        const empty = document.createElement("div");
        empty.className = "tree-empty";
        empty.textContent = "該当するボーン／グループがありません。";
        container.appendChild(empty);
      }

      this.updateBulkAssignBar();
    }

    handleGroupClick(objIdx, grpIdx, boneName, isToggle, isRange) {
      const key = `${objIdx}:${grpIdx}`;
      this.selectedBoneName = boneName;

      if (isRange && this.lastClickedGroupKey && this.visibleGroupKeys.includes(this.lastClickedGroupKey)) {
        const a = this.visibleGroupKeys.indexOf(this.lastClickedGroupKey);
        const b = this.visibleGroupKeys.indexOf(key);
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const existing = new Set(this.selectedGroups.map((r) => `${r[0]}:${r[1]}`));
        for (let i = lo; i <= hi; i++) existing.add(this.visibleGroupKeys[i]);
        this.selectedGroups = Array.from(existing).map((k) => k.split(":").map(Number));
      } else if (isToggle) {
        const existingIdx = this.selectedGroups.findIndex((r) => r[0] === objIdx && r[1] === grpIdx);
        if (existingIdx >= 0) this.selectedGroups.splice(existingIdx, 1);
        else this.selectedGroups.push([objIdx, grpIdx]);
        this.lastClickedGroupKey = key;
      } else {
        this.selectedGroups = [[objIdx, grpIdx]];
        this.lastClickedGroupKey = key;
      }

      this.renderBoneTree();
      this.syncInspector();
      this.syncViewportHighlights();
    }

    updateBulkAssignBar() {
      const bar = document.getElementById("bulkAssignBar");
      const countEl = document.getElementById("bulkCount");
      const select = document.getElementById("bulkBoneSelect");
      const skin = this.getActiveSkin();

      if (!bar || !skin) return;
      if (this.selectedGroups.length === 0) {
        bar.classList.add("hidden");
        return;
      }
      bar.classList.remove("hidden");
      countEl.textContent = `${this.selectedGroups.length}件選択`;

      const prevVal = select.value;
      select.innerHTML = "";
      for (const b of skin.bones) {
        const opt = document.createElement("option");
        opt.value = b.name;
        opt.textContent = b.name;
        select.appendChild(opt);
      }
      if (this.selectedBoneName && skin.getBoneByName(this.selectedBoneName)) {
        select.value = this.selectedBoneName;
      } else if (skin.getBoneByName(prevVal)) {
        select.value = prevVal;
      }
    }

    syncPivotInputs(pivot) {
      const px = document.getElementById("pivotX");
      const py = document.getElementById("pivotY");
      const pz = document.getElementById("pivotZ");
      if (!px || !py || !pz) return;
      px.value = String(roundCoord(pivot[0]));
      py.value = String(roundCoord(pivot[1]));
      pz.value = String(roundCoord(pivot[2]));
    }

    syncInspector() {
      const skin = this.getActiveSkin();
      if (!skin) return;

      // Skin fields
      document.getElementById("skinNameInput").value = skin.name;
      document.getElementById("skinGeoInput").value = skin.geometryName;
      document.getElementById("skinTexInput").value = skin.textureName;
      document.getElementById("skinTypeSelect").value = skin.type;
      document.getElementById("skinScaleInput").value = String(skin.modelScale);
      document.getElementById("cfgModelScale").value = String(skin.modelScale);

      // Selected group summary
      const grpSec = document.getElementById("groupInfoSection");
      if (this.selectedGroups.length === 1 && skin.model) {
        const [oi, gi] = this.selectedGroups[0];
        const obj = skin.model.objects[oi];
        const grp = obj ? obj.groups[gi] : null;
        if (grp) {
          grpSec.classList.remove("hidden");
          document.getElementById("groupInfoName").textContent = grp.displayName;
          document.getElementById("groupInfoFaces").textContent = `${grp.end - grp.start} 面 / ${grp.vertexEnd - grp.vertexStart} 三角形`;
          const boneSel = document.getElementById("groupBoneSelect");
          boneSel.innerHTML = "";
          for (const b of skin.bones) {
            const opt = document.createElement("option");
            opt.value = b.name;
            opt.textContent = b.name;
            boneSel.appendChild(opt);
          }
          const owner = skin.findBoneForGroup(oi, gi);
          if (owner) boneSel.value = owner.name;
        } else {
          grpSec.classList.add("hidden");
        }
      } else {
        grpSec.classList.add("hidden");
      }

      // Selected bone editor
      const bone = this.getSelectedBone();
      const boneSec = document.getElementById("boneEditorSection");
      if (!bone) {
        boneSec.classList.add("hidden");
        return;
      }
      boneSec.classList.remove("hidden");

      document.getElementById("boneNameInput").value = bone.name;
      const parentSel = document.getElementById("boneParentSelect");
      parentSel.innerHTML = "";
      const noneOpt = document.createElement("option");
      noneOpt.value = "";
      noneOpt.textContent = "(なし / ルート)";
      parentSel.appendChild(noneOpt);
      for (const b of skin.bones) {
        if (b.name === bone.name) continue;
        if (skin.isDescendantBone(b.name, bone.name)) continue; // cycle guard!
        const opt = document.createElement("option");
        opt.value = b.name;
        opt.textContent = b.name;
        parentSel.appendChild(opt);
      }
      parentSel.value = bone.parent && skin.getBoneByName(bone.parent) ? bone.parent : "";

      this.syncPivotInputs(bone.pivot);
      document.getElementById("deleteBoneBtn").disabled = skin.bones.length <= 1;

      this.renderLocators(bone);
    }

    renderLocators(bone) {
      const container = document.getElementById("locatorList");
      container.innerHTML = "";
      const locs = bone.locators && typeof bone.locators === "object" ? Object.entries(bone.locators) : [];
      if (locs.length === 0) {
        const empty = document.createElement("div");
        empty.className = "locator-empty";
        empty.textContent = "ロケーターはありません。";
        container.appendChild(empty);
        return;
      }

      for (const [locName, pos] of locs) {
        const card = document.createElement("div");
        card.className = "locator-card";

        const topRow = document.createElement("div");
        topRow.className = "locator-top";

        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.className = "input-sm";
        nameInput.value = locName;
        nameInput.addEventListener("change", () => {
          const nextName = nameInput.value.trim();
          if (!nextName || nextName === locName) {
            nameInput.value = locName;
            return;
          }
          if (bone.locators[nextName]) {
            this.toast.warn("同名のロケーターがすでに存在します。");
            nameInput.value = locName;
            return;
          }
          this.pushHistory();
          const val = bone.locators[locName];
          delete bone.locators[locName];
          bone.locators[nextName] = val;
          this.renderLocators(bone);
          this.scheduleSave();
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-xs btn-danger-ghost";
        delBtn.textContent = "削除";
        delBtn.addEventListener("click", () => {
          this.pushHistory();
          delete bone.locators[locName];
          if (Object.keys(bone.locators).length === 0) delete bone.locators;
          this.renderLocators(bone);
          this.syncViewportHighlights();
          this.scheduleSave();
        });

        topRow.appendChild(nameInput);
        topRow.appendChild(delBtn);

        const coordsRow = document.createElement("div");
        coordsRow.className = "vec3-row";
        const labels = ["X", "Y", "Z"];
        labels.forEach((lbl, axis) => {
          const wrap = document.createElement("label");
          wrap.className = `vec3-field axis-${lbl.toLowerCase()}`;
          const sp = document.createElement("span");
          sp.textContent = lbl;
          const inp = document.createElement("input");
          inp.type = "number";
          inp.step = "0.5";
          inp.value = String(roundCoord(pos[axis]));
          inp.addEventListener("change", () => {
            const v = parseFloat(inp.value);
            if (!Number.isFinite(v)) {
              inp.value = String(roundCoord(pos[axis]));
              return;
            }
            this.pushHistory();
            bone.locators[locName][axis] = roundCoord(v);
            this.syncViewportHighlights();
            this.scheduleSave();
          });
          wrap.appendChild(sp);
          wrap.appendChild(inp);
          coordsRow.appendChild(wrap);
        });

        card.appendChild(topRow);
        card.appendChild(coordsRow);
        container.appendChild(card);
      }
    }

    syncTextureViewer() {
      const skin = this.getActiveSkin();
      if (!skin) return;
      const imgEl = document.getElementById("texturePreviewImg");
      const metaEl = document.getElementById("textureMeta");
      const warnEl = document.getElementById("textureWarning");

      const url = skin.imageUrl || this.defaultTexUrl;
      imgEl.src = url;
      const w = skin.image ? (skin.image.naturalWidth || skin.image.width) : 0;
      const h = skin.image ? (skin.image.naturalHeight || skin.image.height) : 0;
      const statusText = skin.imageUrl ? "カスタム画像" : "デフォルトSteve(仮)";
      metaEl.textContent = `${w} × ${h} px ／ ${statusText}`;

      const msgs = [];
      if (!skin.imageUrl) {
        msgs.push("※未設定のためデフォルトテクスチャを表示・書き出しします。");
      }
      if (w > 0 && h > 0 && (w !== h && w !== h * 2)) {
        msgs.push("※正方形(例:64×64)または2:1(64×32)以外の比率です。UVがズレる場合があります。");
      }
      warnEl.textContent = msgs.join(" ");
      warnEl.classList.toggle("hidden", msgs.length === 0);

      this.applyTextureZoom(w, h);
    }

    applyTextureZoom(w, h) {
      const imgEl = document.getElementById("texturePreviewImg");
      const zoom = this.settings.textureZoom || "fit";
      document.querySelectorAll("[data-tex-zoom]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.texZoom === zoom);
      });
      if (zoom === "fit") {
        imgEl.style.width = "100%";
        imgEl.style.height = "auto";
        imgEl.style.maxWidth = "256px";
      } else {
        const mult = parseInt(zoom, 10) || 1;
        const baseW = w || 64;
        imgEl.style.maxWidth = "none";
        imgEl.style.width = `${baseW * mult}px`;
        imgEl.style.height = "auto";
      }
    }

    // ---------------- Actions ----------------
    async addSkin() {
      this.pushHistory();
      const idx = this.skins.length;
      const skin = new Skin({
        name: `Skin #${idx}`,
        geometryName: `geometry.n${idx}`,
        textureName: `skin_${idx}.png`,
        type: "free",
        modelStr: null,
        modelScale: 1,
        imageUrl: null,
        bones: DefaultAssets.createDefaultBones()
      });
      await skin.loadImageElement(this.defaultTexUrl);
      this.updateSkinThumbnail(skin);
      this.skins.push(skin);
      this.activeSkinIndex = this.skins.length - 1;
      this.renderSkinList();
      this.activateSkin(this.activeSkinIndex, true);
      this.scheduleSave();
      this.toast.success("新しいスキンを追加しました。");
    }

    async duplicateSkin() {
      const curr = this.getActiveSkin();
      if (!curr) return;
      this.pushHistory();
      const copyData = curr.serialize();
      copyData.id = DefaultAssets.generateUUID();
      copyData.name = `${curr.name} Copy`;
      const idx = this.skins.length;
      copyData.geometryName = this.makeUniqueGeometryName(`geometry.n${idx}`);
      copyData.textureName = this.makeUniqueTextureName(`skin_${idx}.png`);

      const skin = new Skin(copyData);
      await skin.loadImageElement(this.defaultTexUrl);
      this.updateSkinThumbnail(skin);
      this.skins.splice(this.activeSkinIndex + 1, 0, skin);
      this.activeSkinIndex += 1;
      this.renderSkinList();
      this.activateSkin(this.activeSkinIndex, false);
      this.scheduleSave();
      this.toast.success("スキンを複製しました。");
    }

    makeUniqueGeometryName(base) {
      const used = new Set(this.skins.map((s) => s.geometryName));
      if (!used.has(base)) return base;
      let i = 1;
      while (used.has(`${base}_${i}`)) i++;
      return `${base}_${i}`;
    }

    makeUniqueTextureName(base) {
      const used = new Set(this.skins.map((s) => s.textureName));
      if (!used.has(base)) return base;
      const dot = base.lastIndexOf(".");
      const stem = dot >= 0 ? base.slice(0, dot) : base;
      const ext = dot >= 0 ? base.slice(dot) : ".png";
      let i = 1;
      while (used.has(`${stem}_${i}${ext}`)) i++;
      return `${stem}_${i}${ext}`;
    }

    async deleteSkin() {
      if (this.skins.length <= 1) {
        this.toast.warn("最後の1件は削除できません。");
        return;
      }
      const skin = this.getActiveSkin();
      const ok = await this.confirmDialog.open(
        "スキンの削除",
        `「${skin.name}」を削除しますか？（Ctrl+Zで取り消せます）`,
        "削除",
        true
      );
      if (!ok) return;
      this.pushHistory();
      this.skins.splice(this.activeSkinIndex, 1);
      this.activeSkinIndex = Math.max(0, Math.min(this.skins.length - 1, this.activeSkinIndex));
      this.renderSkinList();
      this.activateSkin(this.activeSkinIndex, false);
      this.scheduleSave();
      this.toast.info("スキンを削除しました。");
    }

    async loadObjFile(file) {
      const skin = this.getActiveSkin();
      if (!skin) return;
      try {
        const text = await file.text();
        const testModel = ObjModel.parse(text, { scale: skin.modelScale });
        if (testModel.vertexData.length === 0 || testModel.indices.length === 0) {
          this.toast.error("有効な頂点・面データが見つかりませんでした。");
          return;
        }
        this.pushHistory();
        const res = skin.setModelString(text, skin.modelScale, true);
        this.selectedGroups = [];
        this.updateSkinThumbnail(skin);
        this.activateSkin(this.activeSkinIndex, true);
        this.scheduleSave();

        let msg = `OBJを読み込みました（${testModel.getTriangleCount()}三角形）。`;
        if (res.matched > 0) {
          msg += ` ${res.matched}グループを同名ボーンへ自動割り当て。`;
        }
        this.toast.success(msg);
        if (testModel.warnings.length > 0) {
          this.toast.warn(testModel.warnings.join(" "));
        }
      } catch (err) {
        this.toast.error("OBJ読み込みエラー: " + err.message);
      }
    }

    async loadImageFile(file) {
      const skin = this.getActiveSkin();
      if (!skin) return;
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("ファイル読み込みに失敗しました。"));
          reader.readAsDataURL(file);
        });
        this.pushHistory();
        skin.imageUrl = dataUrl;
        await skin.loadImageElement(this.defaultTexUrl);
        this.updateSkinThumbnail(skin);
        this.renderer.setTexture(skin.image);
        this.renderSkinList();
        this.syncTextureViewer();
        this.requestRender();
        this.scheduleSave();
        const isPng = file.type === "image/png" || file.name.toLowerCase().endsWith(".png");
        if (!isPng) {
          this.toast.info("画像を読み込みました（書き出し時に自動でPNG変換されます）。");
        } else {
          this.toast.success("テクスチャを読み込みました。");
        }
      } catch (err) {
        this.toast.error("画像読み込みエラー: " + err.message);
      }
    }

    async removeModelFromActiveSkin() {
      const skin = this.getActiveSkin();
      if (!skin || !skin.model) return;
      const ok = await this.confirmDialog.open(
        "モデルのクリア",
        `「${skin.name}」の3Dモデルを外しますか？`,
        "クリア",
        true
      );
      if (!ok) return;
      this.pushHistory();
      skin.setModelString(null, skin.modelScale, false);
      this.selectedGroups = [];
      this.updateSkinThumbnail(skin);
      this.activateSkin(this.activeSkinIndex, false);
      this.scheduleSave();
    }

    resetTextureToDefault() {
      const skin = this.getActiveSkin();
      if (!skin || !skin.imageUrl) return;
      this.pushHistory();
      skin.imageUrl = null;
      skin.loadImageElement(this.defaultTexUrl).then(() => {
        this.updateSkinThumbnail(skin);
        this.renderer.setTexture(skin.image);
        this.renderSkinList();
        this.syncTextureViewer();
        this.requestRender();
        this.scheduleSave();
        this.toast.info("デフォルトテクスチャに戻しました。");
      });
    }

    downloadActiveTexture() {
      const skin = this.getActiveSkin();
      if (!skin || !skin.image) return;
      DefaultAssets.imageToPngBytes(skin.image).then((bytes) => {
        const blob = new Blob([bytes], { type: "image/png" });
        downloadBlob(blob, sanitizeFilename(skin.textureName, "skin.png"));
      }).catch((err) => this.toast.error("PNG出力エラー: " + err.message));
    }

    addBone() {
      const skin = this.getActiveSkin();
      if (!skin) return;
      let baseName = "newBone";
      let i = 1;
      while (skin.getBoneByName(`${baseName}${i}`)) i++;
      const name = `${baseName}${i}`;
      const parentBone = this.getSelectedBone();

      this.pushHistory();
      const newBone = {
        name,
        pivot: parentBone ? [parentBone.pivot[0], parentBone.pivot[1], parentBone.pivot[2]] : [0, 0, 0],
        groups: []
      };
      if (parentBone) newBone.parent = parentBone.name;
      skin.bones.push(newBone);
      this.selectedBoneName = name;
      this.selectedGroups = [];
      this.renderBoneTree();
      this.syncInspector();
      this.syncViewportHighlights();
      this.scheduleSave();
      this.toast.success(`ボーン「${name}」を追加しました。`);
    }

    renameSelectedBone(newName) {
      const skin = this.getActiveSkin();
      const bone = this.getSelectedBone();
      if (!skin || !bone) return;
      const trimmed = String(newName || "").trim();
      if (!trimmed || trimmed === bone.name) {
        document.getElementById("boneNameInput").value = bone.name;
        return;
      }
      if (skin.getBoneByName(trimmed)) {
        this.toast.warn(`同名のボーン「${trimmed}」がすでに存在します。`);
        document.getElementById("boneNameInput").value = bone.name;
        return;
      }
      this.pushHistory();
      const oldName = bone.name;
      bone.name = trimmed;
      for (const b of skin.bones) {
        if (b.parent === oldName) b.parent = trimmed;
      }
      this.selectedBoneName = trimmed;
      this.renderBoneTree();
      this.syncInspector();
      this.scheduleSave();
    }

    async deleteSelectedBone() {
      const skin = this.getActiveSkin();
      const bone = this.getSelectedBone();
      if (!skin || !bone || skin.bones.length <= 1) return;
      const ok = await this.confirmDialog.open(
        "ボーンの削除",
        `ボーン「${bone.name}」を削除しますか？\n割り当て済みのグループと子ボーンは親ボーンへ引き継がれます。`,
        "削除",
        true
      );
      if (!ok) return;

      this.pushHistory();
      const parentName = bone.parent && skin.getBoneByName(bone.parent) ? bone.parent : null;
      const targetBone = (parentName && skin.getBoneByName(parentName)) ||
        skin.bones.find((b) => b.name !== bone.name);

      // Re-parent children
      for (const b of skin.bones) {
        if (b.parent === bone.name) {
          if (parentName) b.parent = parentName;
          else delete b.parent;
        }
      }
      // Move groups
      if (targetBone && bone.groups.length > 0) {
        targetBone.groups.push(...bone.groups);
      }
      skin.bones = skin.bones.filter((b) => b.name !== bone.name);
      this.selectedBoneName = targetBone ? targetBone.name : null;
      this.selectedGroups = [];
      this.renderBoneTree();
      this.syncInspector();
      this.syncViewportHighlights();
      this.scheduleSave();
    }

    addLocator() {
      const bone = this.getSelectedBone();
      if (!bone) return;
      this.pushHistory();
      if (!bone.locators) bone.locators = {};
      let i = 1;
      while (bone.locators[`locator_${i}`]) i++;
      bone.locators[`locator_${i}`] = [
        roundCoord(bone.pivot[0]),
        roundCoord(bone.pivot[1]),
        roundCoord(bone.pivot[2])
      ];
      this.renderLocators(bone);
      this.syncViewportHighlights();
      this.scheduleSave();
    }

    // ---------------- Project JSON Save / Load ----------------
    exportProjectJson() {
      const payload = {
        format: "skin-studio-project",
        version: 1,
        exportedAt: new Date().toISOString(),
        meta: this.meta,
        settings: this.settings,
        skins: this.skins.map((s) => s.serialize())
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const base = sanitizeFilename(this.meta.exportFilename || this.meta.packName, "skin-studio");
      downloadBlob(blob, `${base}.skinproj.json`);
      this.toast.success("プロジェクトJSONを保存しました。");
    }

    async importProjectJsonFile(file) {
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        if (!data || !Array.isArray(data.skins) || data.skins.length === 0) {
          this.toast.error("有効なプロジェクトJSONではありません（skins配列が見つかりません）。");
          return;
        }
        const ok = await this.confirmDialog.open(
          "プロジェクトの読み込み",
          `「${file.name}」（${data.skins.length}件のスキン）で現在の作業内容を置き換えますか？`,
          "読み込む",
          false
        );
        if (!ok) return;

        this.pushHistory();
        if (data.meta && typeof data.meta === "object") {
          this.meta = Object.assign({}, this.meta, data.meta);
        }
        if (data.settings && typeof data.settings === "object") {
          this.settings = Object.assign({}, this.settings, data.settings);
        }
        this.skins = data.skins.map((s) => new Skin(s));
        this.activeSkinIndex = 0;
        this.selectedGroups = [];
        this.selectedBoneName = null;

        for (const skin of this.skins) {
          await skin.loadImageElement(this.defaultTexUrl);
          this.updateSkinThumbnail(skin);
        }

        this.applySettingsToRenderer();
        this.updateViewToolbarUI();
        this.renderSkinList();
        this.activateSkin(0, true);
        this.scheduleSave();
        this.toast.success(`プロジェクトを読み込みました（${this.skins.length}件）。`);
      } catch (err) {
        this.toast.error("プロジェクト読込エラー: " + err.message);
      }
    }

    // ---------------- Export Modal & Validation ----------------
    openExportModal() {
      this.populateExportModal();
      this.runExportValidation();
      document.getElementById("exportModal").classList.remove("hidden");
    }

    closeExportModal() {
      document.getElementById("exportModal").classList.add("hidden");
    }

    populateExportModal() {
      document.getElementById("expPackName").value = this.meta.packName;
      document.getElementById("expPackDesc").value = this.meta.packDescription;
      document.getElementById("expVerMajor").value = String(this.meta.packVersion[0]);
      document.getElementById("expVerMinor").value = String(this.meta.packVersion[1]);
      document.getElementById("expVerPatch").value = String(this.meta.packVersion[2]);
      document.getElementById("expHeaderUuid").value = this.meta.headerUuid;
      document.getElementById("expModuleUuid").value = this.meta.moduleUuid;
      document.getElementById("expSerializeName").value = this.meta.serializeName;
      document.getElementById("expLocalizationName").value = this.meta.localizationName;
      document.getElementById("expGeoVersion").value = this.meta.geometryVersion;
      document.getElementById("expQuadWorkaround").checked = !!this.meta.quadWorkaround;
      document.getElementById("expFlipX").checked = !!this.meta.flipXOnExport;
      document.getElementById("expFlipWinding").checked = !!this.meta.flipWindingOnExport;
      document.getElementById("expFlipLocatorX").checked = !!this.meta.flipLocatorXOnExport;
      document.getElementById("expFormat").value = this.meta.exportFormat;
      document.getElementById("expFilename").value = this.meta.exportFilename;
      document.getElementById("expCompression").value = this.meta.compression;

      const deflateNote = document.getElementById("expDeflateNote");
      deflateNote.textContent = ZipBuilder.isDeflateSupported()
        ? "このブラウザはCompressionStream(DEFLATE)に対応しています。"
        : "このブラウザはDEFLATE非対応のため自動的にSTORE(無圧縮)になります。";

      // Per-skin table
      const tbody = document.getElementById("expSkinsTbody");
      tbody.innerHTML = "";
      this.skins.forEach((skin, idx) => {
        const tr = document.createElement("tr");

        const tdIdx = document.createElement("td");
        tdIdx.textContent = `#${idx}`;

        const tdName = document.createElement("td");
        const nameInp = document.createElement("input");
        nameInp.type = "text";
        nameInp.className = "input-sm";
        nameInp.value = skin.name;
        nameInp.addEventListener("input", () => {
          skin.name = nameInp.value;
          this.renderSkinList();
          if (idx === this.activeSkinIndex) document.getElementById("skinNameInput").value = skin.name;
          this.runExportValidation();
          this.scheduleSave();
        });
        tdName.appendChild(nameInp);

        const tdGeo = document.createElement("td");
        const geoInp = document.createElement("input");
        geoInp.type = "text";
        geoInp.className = "input-sm";
        geoInp.value = skin.geometryName;
        geoInp.addEventListener("input", () => {
          skin.geometryName = geoInp.value.trim();
          if (idx === this.activeSkinIndex) document.getElementById("skinGeoInput").value = skin.geometryName;
          this.runExportValidation();
          this.scheduleSave();
        });
        tdGeo.appendChild(geoInp);

        const tdTex = document.createElement("td");
        const texInp = document.createElement("input");
        texInp.type = "text";
        texInp.className = "input-sm";
        texInp.value = skin.textureName;
        texInp.addEventListener("input", () => {
          skin.textureName = texInp.value.trim();
          if (idx === this.activeSkinIndex) document.getElementById("skinTexInput").value = skin.textureName;
          this.runExportValidation();
          this.scheduleSave();
        });
        tdTex.appendChild(texInp);

        const tdType = document.createElement("td");
        const typeSel = document.createElement("select");
        typeSel.className = "input-sm";
        typeSel.innerHTML = `<option value="free">free</option><option value="paid">paid</option>`;
        typeSel.value = skin.type;
        typeSel.addEventListener("change", () => {
          skin.type = typeSel.value === "paid" ? "paid" : "free";
          if (idx === this.activeSkinIndex) document.getElementById("skinTypeSelect").value = skin.type;
          this.scheduleSave();
        });
        tdType.appendChild(typeSel);

        tr.appendChild(tdIdx);
        tr.appendChild(tdName);
        tr.appendChild(tdGeo);
        tr.appendChild(tdTex);
        tr.appendChild(tdType);
        tbody.appendChild(tr);
      });
    }

    syncMetaFromExportModal() {
      this.meta.packName = document.getElementById("expPackName").value;
      this.meta.packDescription = document.getElementById("expPackDesc").value;
      this.meta.packVersion = [
        Math.max(0, parseInt(document.getElementById("expVerMajor").value, 10) || 0),
        Math.max(0, parseInt(document.getElementById("expVerMinor").value, 10) || 0),
        Math.max(0, parseInt(document.getElementById("expVerPatch").value, 10) || 0)
      ];
      this.meta.headerUuid = document.getElementById("expHeaderUuid").value.trim();
      this.meta.moduleUuid = document.getElementById("expModuleUuid").value.trim();
      this.meta.serializeName = document.getElementById("expSerializeName").value.trim();
      this.meta.localizationName = document.getElementById("expLocalizationName").value;
      this.meta.geometryVersion = document.getElementById("expGeoVersion").value === "1.12.0" ? "1.12.0" : "1.8.0";
      this.meta.quadWorkaround = document.getElementById("expQuadWorkaround").checked;
      this.meta.flipXOnExport = document.getElementById("expFlipX").checked;
      this.meta.flipWindingOnExport = document.getElementById("expFlipWinding").checked;
      this.meta.flipLocatorXOnExport = document.getElementById("expFlipLocatorX").checked;
      this.meta.exportFormat = document.getElementById("expFormat").value === "zip" ? "zip" : "mcpack";
      this.meta.exportFilename = document.getElementById("expFilename").value.trim();
      this.meta.compression = document.getElementById("expCompression").value === "store" ? "store" : "deflate";
      this.updateViewToolbarUI();
      this.scheduleSave();
    }

    runExportValidation() {
      this.syncMetaFromExportModal();
      const errors = [];
      const warnings = [];
      const infos = [];

      if (!this.meta.packName.trim()) {
        errors.push("パック名が空です。");
      }
      if (!UUID_RE.test(this.meta.headerUuid)) {
        errors.push("Header UUID の形式が不正です。");
      }
      if (!UUID_RE.test(this.meta.moduleUuid)) {
        errors.push("Module UUID の形式が不正です。");
      }
      if (this.meta.headerUuid.toLowerCase() === this.meta.moduleUuid.toLowerCase()) {
        errors.push("Header UUID と Module UUID が同じです。再生成してください。");
      }
      if (this.skins.length === 0) {
        errors.push("スキンが1件もありません。");
      }

      const geoSeen = new Set();
      const texSeen = new Set();
      for (let i = 0; i < this.skins.length; i++) {
        const s = this.skins[i];
        const tag = `[#${i} ${s.name || "無名"}]`;
        if (!s.name.trim()) warnings.push(`${tag} 表示名が空です。`);
        if (!s.geometryName) {
          errors.push(`${tag} geometry識別子が空です。`);
        } else if (geoSeen.has(s.geometryName)) {
          errors.push(`${tag} geometry識別子「${s.geometryName}」が重複しています。`);
        } else {
          geoSeen.add(s.geometryName);
        }

        if (!s.textureName) {
          errors.push(`${tag} textureファイル名が空です。`);
        } else if (texSeen.has(s.textureName.toLowerCase())) {
          errors.push(`${tag} textureファイル名「${s.textureName}」が重複しています。`);
        } else {
          texSeen.add(s.textureName.toLowerCase());
        }

        if (!s.model) {
          warnings.push(`${tag} 3Dモデルが未設定です（空のボーン構成で出力されます）。`);
        } else {
          const tri = s.model.getTriangleCount();
          if (tri > 10000) {
            warnings.push(`${tag} 三角形数が非常に多いです (${tri} tri)。ゲーム内で重くなる可能性があります。`);
          } else if (tri > 5000) {
            warnings.push(`${tag} 三角形数が多めです (${tri} tri)。`);
          }
          const emptyBones = s.bones.filter((b) => b.groups.length === 0).length;
          if (emptyBones > 0) {
            infos.push(`${tag} グループ未割当ボーン: ${emptyBones} 件`);
          }
        }

        if (!s.imageUrl) {
          warnings.push(`${tag} カスタム画像が未設定のためデフォルトテクスチャを使用します。`);
        } else if (!s.imageUrl.startsWith("data:image/png")) {
          infos.push(`${tag} PNG以外の画像です。書き出し時に自動でPNG変換します。`);
        }
      }

      const listEl = document.getElementById("validationList");
      listEl.innerHTML = "";
      const addItem = (text, cls) => {
        const li = document.createElement("li");
        li.className = `val-item ${cls}`;
        li.textContent = text;
        listEl.appendChild(li);
      };

      errors.forEach((m) => addItem("エラー: " + m, "val-error"));
      warnings.forEach((m) => addItem("警告: " + m, "val-warn"));
      infos.forEach((m) => addItem("情報: " + m, "val-info"));
      if (errors.length === 0 && warnings.length === 0) {
        addItem(`チェックOK: ${this.skins.length} スキンを書き出す準備ができています。`, "val-ok");
      }

      const confirmBtn = document.getElementById("confirmExportBtn");
      confirmBtn.disabled = errors.length > 0;
      confirmBtn.textContent = warnings.length > 0 && errors.length === 0
        ? "警告を承知の上で書き出し"
        : "書き出しを実行";

      return { errors, warnings };
    }

    async executeExport() {
      const check = this.runExportValidation();
      if (check.errors.length > 0) return;

      const btn = document.getElementById("confirmExportBtn");
      btn.disabled = true;
      btn.textContent = "生成中…";

      try {
        const zip = new ZipBuilder();

        // manifest.json
        const manifest = {
          format_version: 2,
          header: {
            name: this.meta.packName.trim(),
            description: this.meta.packDescription.trim(),
            uuid: this.meta.headerUuid,
            version: this.meta.packVersion.slice(0, 3)
          },
          modules: [
            {
              type: "skin_pack",
              uuid: this.meta.moduleUuid,
              version: this.meta.packVersion.slice(0, 3)
            }
          ]
        };
        zip.addText("manifest.json", JSON.stringify(manifest, null, 2));

        // skins.json
        const skinsJson = {
          skins: this.skins.map((s) => ({
            localization_name: s.name,
            geometry: s.geometryName,
            texture: s.textureName,
            type: s.type
          })),
          serialize_name: this.meta.serializeName || "custom_skin_pack",
          localization_name: this.meta.localizationName || this.meta.packName.trim()
        };
        zip.addText("skins.json", JSON.stringify(skinsJson, null, 2));

        // geometry.json
        const exportOpts = {
          flipX: this.meta.flipXOnExport,
          flipLocatorX: this.meta.flipLocatorXOnExport,
          quadWorkaround: this.meta.quadWorkaround,
          flipWinding: this.meta.flipWindingOnExport
        };

        let geometryJson;
        if (this.meta.geometryVersion === "1.12.0") {
          geometryJson = {
            format_version: "1.12.0",
            "minecraft:geometry": this.skins.map((s) => {
              const tw = s.image ? (s.image.naturalWidth || s.image.width || 64) : 64;
              const th = s.image ? (s.image.naturalHeight || s.image.height || 64) : 64;
              return {
                description: {
                  identifier: s.geometryName,
                  texture_width: tw,
                  texture_height: th
                },
                bones: s.buildGeometryBones(exportOpts)
              };
            })
          };
        } else {
          geometryJson = { format_version: "1.8.0" };
          for (const s of this.skins) {
            const tw = s.image ? (s.image.naturalWidth || s.image.width || 64) : 64;
            const th = s.image ? (s.image.naturalHeight || s.image.height || 64) : 64;
            geometryJson[s.geometryName] = {
              texturewidth: tw,
              textureheight: th,
              bones: s.buildGeometryBones(exportOpts)
            };
          }
        }
        zip.addText("geometry.json", JSON.stringify(geometryJson, null, 2));

        // Textures (guaranteed PNG)
        for (const s of this.skins) {
          const img = s.image || await s.loadImageElement(this.defaultTexUrl);
          const pngBytes = await DefaultAssets.imageToPngBytes(img);
          zip.addBytes(s.textureName, pngBytes);
        }

        const result = await zip.build({
          compression: this.meta.compression,
          mimeType: "application/zip"
        });

        const baseName = sanitizeFilename(this.meta.exportFilename || this.meta.packName, "custom-skinpack");
        const ext = this.meta.exportFormat === "zip" ? "zip" : "mcpack";
        downloadBlob(result.blob, `${baseName}.${ext}`);

        this.closeExportModal();
        let msg = `${baseName}.${ext} を出力しました（${result.methodUsed} / ${formatBytes(result.blob.size)}）。`;
        if (result.deflateFallback) {
          msg += " ※DEFLATE非対応のため無圧縮で出力しました。";
        }
        this.toast.success(msg);
      } catch (err) {
        this.toast.error("書き出しに失敗しました: " + (err ? err.message : String(err)));
      } finally {
        btn.disabled = false;
        this.runExportValidation();
      }
    }

    // ---------------- Event Binding ----------------
    bindDomEvents() {
      // Top bar actions
      document.getElementById("addSkinBtn").addEventListener("click", () => this.addSkin());
      document.getElementById("dupSkinBtn").addEventListener("click", () => this.duplicateSkin());
      document.getElementById("deleteSkinBtn").addEventListener("click", () => this.deleteSkin());
      document.getElementById("moveSkinLeftBtn").addEventListener("click", () => {
        this.moveSkin(this.activeSkinIndex, this.activeSkinIndex - 1);
      });
      document.getElementById("moveSkinRightBtn").addEventListener("click", () => {
        this.moveSkin(this.activeSkinIndex, this.activeSkinIndex + 1);
      });
      document.getElementById("undoBtn").addEventListener("click", () => this.undo());
      document.getElementById("redoBtn").addEventListener("click", () => this.redo());
      document.getElementById("saveProjBtn").addEventListener("click", () => this.exportProjectJson());
      document.getElementById("loadProjBtn").addEventListener("click", () => {
        document.getElementById("projFileInput").click();
      });
      document.getElementById("projFileInput").addEventListener("change", (ev) => {
        const f = ev.target.files[0];
        if (f) this.importProjectJsonFile(f);
        ev.target.value = "";
      });
      document.getElementById("exportBtn").addEventListener("click", () => this.openExportModal());

      // Camera presets & zoom
      document.querySelectorAll("[data-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const skin = this.getActiveSkin();
          this.renderer.setCameraPreset(btn.dataset.preset, skin && skin.model ? skin.model.bounds : null);
        });
      });
      document.getElementById("zoomInBtn").addEventListener("click", () => this.renderer.zoomByFactor(0.82));
      document.getElementById("zoomOutBtn").addEventListener("click", () => this.renderer.zoomByFactor(1.22));

      // Background presets
      document.querySelectorAll("[data-bg]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.settings.bgPreset = btn.dataset.bg;
          this.applySettingsToRenderer();
          this.updateViewToolbarUI();
          this.scheduleSave();
        });
      });

      // View toggles
      const viewToggles = [
        ["toggleGrid", "showGrid"],
        ["toggleAxes", "showAxes"],
        ["toggleWireframe", "showWireframe"],
        ["toggleAlpha", "alphaBlend"],
        ["toggleCull", "backfaceCull"],
        ["toggleDim", "dimUnselected"],
        ["togglePreviewFlipX", "previewFlipX"]
      ];
      viewToggles.forEach(([id, key]) => {
        document.getElementById(id).addEventListener("click", () => {
          this.settings[key] = !this.settings[key];
          this.applySettingsToRenderer();
          if (key === "previewFlipX") {
            for (const skin of this.skins) this.updateSkinThumbnail(skin);
            this.renderSkinList();
          }
          this.updateViewToolbarUI();
          this.scheduleSave();
        });
      });

      // Right panel tabs
      document.querySelectorAll("[data-panel-tab]").forEach((tab) => {
        tab.addEventListener("click", () => {
          const name = tab.dataset.panelTab;
          document.querySelectorAll("[data-panel-tab]").forEach((t) => {
            t.classList.toggle("active", t === tab);
          });
          document.querySelectorAll(".tab-pane").forEach((pane) => {
            pane.classList.toggle("hidden", pane.id !== `tab-${name}`);
          });
          if (name === "texture") this.syncTextureViewer();
        });
      });

      // File import buttons
      document.getElementById("importObjBtn").addEventListener("click", () => {
        document.getElementById("objFileInput").click();
      });
      document.getElementById("objFileInput").addEventListener("change", (ev) => {
        const f = ev.target.files[0];
        if (f) this.loadObjFile(f);
        ev.target.value = "";
      });
      document.getElementById("importImgBtn").addEventListener("click", () => {
        document.getElementById("imgFileInput").click();
      });
      document.getElementById("texUploadBtn").addEventListener("click", () => {
        document.getElementById("imgFileInput").click();
      });
      document.getElementById("imgFileInput").addEventListener("change", (ev) => {
        const f = ev.target.files[0];
        if (f) this.loadImageFile(f);
        ev.target.value = "";
      });
      document.getElementById("clearModelBtn").addEventListener("click", () => this.removeModelFromActiveSkin());

      // Bone tree search & actions
      document.getElementById("boneSearchInput").addEventListener("input", (ev) => {
        this.groupSearch = ev.target.value;
        this.renderBoneTree();
      });
      document.getElementById("addBoneBtn").addEventListener("click", () => this.addBone());

      document.getElementById("bulkAssignApplyBtn").addEventListener("click", () => {
        const skin = this.getActiveSkin();
        const target = document.getElementById("bulkBoneSelect").value;
        if (!skin || !target || this.selectedGroups.length === 0) return;
        this.pushHistory();
        skin.assignGroupsToBone(this.selectedGroups, target);
        this.selectedBoneName = target;
        this.renderBoneTree();
        this.syncInspector();
        this.syncViewportHighlights();
        this.scheduleSave();
        this.toast.success(`${this.selectedGroups.length}件を「${target}」へ割り当てました。`);
      });
      document.getElementById("bulkClearBtn").addEventListener("click", () => {
        this.selectedGroups = [];
        this.renderBoneTree();
        this.syncInspector();
        this.syncViewportHighlights();
      });

      // Inspector skin quick fields
      document.getElementById("skinNameInput").addEventListener("change", (ev) => {
        const skin = this.getActiveSkin();
        if (!skin) return;
        this.pushHistory();
        skin.name = ev.target.value.trim() || skin.name;
        ev.target.value = skin.name;
        this.renderSkinList();
        this.scheduleSave();
      });
      document.getElementById("skinGeoInput").addEventListener("change", (ev) => {
        const skin = this.getActiveSkin();
        if (!skin) return;
        this.pushHistory();
        skin.geometryName = ev.target.value.trim();
        this.scheduleSave();
      });
      document.getElementById("skinTexInput").addEventListener("change", (ev) => {
        const skin = this.getActiveSkin();
        if (!skin) return;
        this.pushHistory();
        skin.textureName = ev.target.value.trim();
        this.scheduleSave();
      });
      document.getElementById("skinTypeSelect").addEventListener("change", (ev) => {
        const skin = this.getActiveSkin();
        if (!skin) return;
        this.pushHistory();
        skin.type = ev.target.value === "paid" ? "paid" : "free";
        this.scheduleSave();
      });

      const handleScaleChange = (ev) => {
        const skin = this.getActiveSkin();
        if (!skin) return;
        const val = parseFloat(ev.target.value);
        if (!Number.isFinite(val) || val <= 0) {
          ev.target.value = String(skin.modelScale);
          return;
        }
        this.pushHistory();
        skin.setModelScale(val);
        document.getElementById("skinScaleInput").value = String(skin.modelScale);
        document.getElementById("cfgModelScale").value = String(skin.modelScale);
        this.updateSkinThumbnail(skin);
        this.renderer.setModel(skin.model);
        this.renderer.fitToBounds(skin.model ? skin.model.bounds : null);
        this.renderSkinList();
        this.syncStatsChip();
        this.syncViewportHighlights();
        this.scheduleSave();
      };
      document.getElementById("skinScaleInput").addEventListener("change", handleScaleChange);
      document.getElementById("cfgModelScale").addEventListener("change", handleScaleChange);

      // Single group bone selector
      document.getElementById("groupBoneSelect").addEventListener("change", (ev) => {
        const skin = this.getActiveSkin();
        if (!skin || this.selectedGroups.length !== 1) return;
        this.pushHistory();
        const target = ev.target.value;
        skin.assignGroupsToBone(this.selectedGroups, target);
        this.selectedBoneName = target;
        this.renderBoneTree();
        this.syncInspector();
        this.syncViewportHighlights();
        this.scheduleSave();
      });

      // Bone editor
      document.getElementById("boneNameInput").addEventListener("change", (ev) => {
        this.renameSelectedBone(ev.target.value);
      });
      document.getElementById("boneParentSelect").addEventListener("change", (ev) => {
        const bone = this.getSelectedBone();
        const skin = this.getActiveSkin();
        if (!bone || !skin) return;
        const p = ev.target.value;
        if (p && (p === bone.name || skin.isDescendantBone(p, bone.name))) {
          this.toast.warn("循環参照になるため設定できません。");
          ev.target.value = bone.parent || "";
          return;
        }
        this.pushHistory();
        if (p) bone.parent = p;
        else delete bone.parent;
        this.renderBoneTree();
        this.scheduleSave();
      });
      ["pivotX", "pivotY", "pivotZ"].forEach((id, axis) => {
        document.getElementById(id).addEventListener("change", (ev) => {
          const bone = this.getSelectedBone();
          if (!bone) return;
          const v = parseFloat(ev.target.value);
          if (!Number.isFinite(v)) {
            this.syncPivotInputs(bone.pivot);
            return;
          }
          this.pushHistory();
          bone.pivot[axis] = roundCoord(v);
          this.syncViewportHighlights();
          this.scheduleSave();
        });
      });
      document.getElementById("deleteBoneBtn").addEventListener("click", () => this.deleteSelectedBone());
      document.getElementById("addLocatorBtn").addEventListener("click", () => this.addLocator());

      // Texture tab
      document.querySelectorAll("[data-tex-zoom]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.settings.textureZoom = btn.dataset.texZoom;
          const skin = this.getActiveSkin();
          const w = skin && skin.image ? (skin.image.naturalWidth || skin.image.width) : 64;
          const h = skin && skin.image ? (skin.image.naturalHeight || skin.image.height) : 64;
          this.applyTextureZoom(w, h);
          this.scheduleSave();
        });
      });
      document.getElementById("texDownloadBtn").addEventListener("click", () => this.downloadActiveTexture());
      document.getElementById("texResetBtn").addEventListener("click", () => this.resetTextureToDefault());

      // Settings tab
      document.getElementById("cfgFlipXExport").addEventListener("change", (ev) => {
        this.meta.flipXOnExport = ev.target.checked;
        this.scheduleSave();
      });
      document.getElementById("cfgFlipLocatorX").addEventListener("change", (ev) => {
        this.meta.flipLocatorXOnExport = ev.target.checked;
        this.scheduleSave();
      });
      document.getElementById("cfgFlipWinding").addEventListener("change", (ev) => {
        this.meta.flipWindingOnExport = ev.target.checked;
        this.scheduleSave();
      });
      document.getElementById("cfgPreviewFlipX").addEventListener("change", (ev) => {
        this.settings.previewFlipX = ev.target.checked;
        this.applySettingsToRenderer();
        for (const s of this.skins) this.updateSkinThumbnail(s);
        this.renderSkinList();
        this.updateViewToolbarUI();
        this.scheduleSave();
      });
      document.getElementById("migrateLegacyBtn").addEventListener("click", () => this.migrateLegacyStorage());
      document.getElementById("resetWorkspaceBtn").addEventListener("click", async () => {
        const ok = await this.confirmDialog.open(
          "プロジェクトの初期化",
          "保存データを削除し、デフォルトのSteveスキン1件の状態に戻します。よろしいですか？",
          "初期化する",
          true
        );
        if (!ok) return;
        await StudioStorage.clearState();
        this.history.clear();
        this.createInitialDefaultSkin();
        for (const s of this.skins) {
          await s.loadImageElement(this.defaultTexUrl);
          this.updateSkinThumbnail(s);
        }
        this.selectedGroups = [];
        this.selectedBoneName = null;
        this.activateSkin(0, true);
        this.toast.info("プロジェクトを初期化しました。");
      });

      // Export modal events
      document.getElementById("closeExportModalBtn").addEventListener("click", () => this.closeExportModal());
      document.getElementById("cancelExportBtn").addEventListener("click", () => this.closeExportModal());
      document.getElementById("exportModal").addEventListener("click", (ev) => {
        if (ev.target.id === "exportModal") this.closeExportModal();
      });
      document.getElementById("regenHeaderUuidBtn").addEventListener("click", () => {
        document.getElementById("expHeaderUuid").value = DefaultAssets.generateUUID();
        this.runExportValidation();
      });
      document.getElementById("regenModuleUuidBtn").addEventListener("click", () => {
        document.getElementById("expModuleUuid").value = DefaultAssets.generateUUID();
        this.runExportValidation();
      });
      document.getElementById("confirmExportBtn").addEventListener("click", () => this.executeExport());

      const expInputs = [
        "expPackName", "expPackDesc", "expVerMajor", "expVerMinor", "expVerPatch",
        "expHeaderUuid", "expModuleUuid", "expSerializeName", "expLocalizationName",
        "expGeoVersion", "expQuadWorkaround", "expFlipX", "expFlipWinding",
        "expFlipLocatorX", "expFormat", "expFilename", "expCompression"
      ];
      expInputs.forEach((id) => {
        const el = document.getElementById(id);
        el.addEventListener("input", () => this.runExportValidation());
        el.addEventListener("change", () => this.runExportValidation());
      });
    }

    bindShortcuts() {
      window.addEventListener("keydown", (ev) => {
        const tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : "";
        const isTyping = tag === "input" || tag === "textarea" || tag === "select";

        if ((ev.ctrlKey || ev.metaKey) && !isTyping) {
          if (ev.key.toLowerCase() === "z" && !ev.shiftKey) {
            ev.preventDefault();
            this.undo();
            return;
          }
          if (ev.key.toLowerCase() === "y" || (ev.key.toLowerCase() === "z" && ev.shiftKey)) {
            ev.preventDefault();
            this.redo();
            return;
          }
        }

        if (isTyping) return;
        const k = ev.key.toLowerCase();
        const skin = this.getActiveSkin();
        const bounds = skin && skin.model ? skin.model.bounds : null;
        if (k === "f") {
          this.renderer.setCameraPreset("fit", bounds);
        } else if (k === "r") {
          this.renderer.setCameraPreset("reset", bounds);
        } else if (k === "escape") {
          this.closeExportModal();
        }
      });
    }

    bindDragAndDrop() {
      const overlay = document.getElementById("dropOverlay");
      let dragDepth = 0;

      const isFileDrag = (ev) => {
        if (!ev.dataTransfer || !ev.dataTransfer.types) return false;
        return Array.from(ev.dataTransfer.types).includes("Files");
      };

      window.addEventListener("dragenter", (ev) => {
        if (!isFileDrag(ev)) return;
        ev.preventDefault();
        dragDepth++;
        overlay.classList.remove("hidden");
      });

      window.addEventListener("dragover", (ev) => {
        if (!isFileDrag(ev)) return;
        ev.preventDefault();
      });

      window.addEventListener("dragleave", (ev) => {
        if (!isFileDrag(ev)) return;
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) overlay.classList.add("hidden");
      });

      window.addEventListener("drop", async (ev) => {
        if (!isFileDrag(ev)) return;
        ev.preventDefault();
        dragDepth = 0;
        overlay.classList.add("hidden");

        const files = Array.from(ev.dataTransfer.files || []);
        for (const f of files) {
          const lower = f.name.toLowerCase();
          if (lower.endsWith(".obj")) {
            await this.loadObjFile(f);
          } else if (lower.endsWith(".json")) {
            await this.importProjectJsonFile(f);
          } else if (f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(lower)) {
            await this.loadImageFile(f);
          } else {
            this.toast.warn(`未対応のファイル形式です: ${f.name}`);
          }
        }
      });
    }
  }

  global.SkinStudioApp = SkinStudioApp;

  document.addEventListener("DOMContentLoaded", () => {
    try {
      const app = new SkinStudioApp();
      global.skinStudio = app;
      app.init();
    } catch (err) {
      console.error(err);
      const container = document.getElementById("toastContainer");
      if (container) {
        const div = document.createElement("div");
        div.className = "toast toast-error";
        div.textContent = "初期化に失敗しました: " + (err ? err.message : String(err));
        container.appendChild(div);
      }
    }
  });
})(window);
