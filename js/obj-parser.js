(function (global) {
  "use strict";

  class ObjModel {
    static INDEX_VERTEX = 0;
    static INDEX_NORMAL = 1;
    static INDEX_UV = 2;

    constructor(vertexData, normalData, uvData, indices) {
      this.vertexData = vertexData;
      this.normalData = normalData;
      this.uvData = uvData;
      this.indices = indices;
      this.objects = [];
      this.warnings = [];
      this.bounds = {
        min: [0, 0, 0],
        max: [0, 0, 0],
        center: [0, 16, 0],
        size: [0, 0, 0],
        radius: 16
      };
    }

    static parseIndex(raw, total) {
      if (!raw) return -1;
      const n = parseInt(raw, 10);
      if (Number.isNaN(n) || n === 0) return -1;
      return n > 0 ? n - 1 : total + n;
    }

    static parse(data, options) {
      const opts = options || {};
      const scale = Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 1;
      const model = new ObjModel([], [], [], []);
      if (typeof data !== "string") return model;

      const lines = data.split(/\r?\n/);
      let vertexNum = 0; // triangle count so far
      let currObject = null;
      let skippedFaces = 0;

      function ensureObject(name) {
        if (!currObject) {
          currObject = {
            name: name || "<default>",
            start: model.indices.length,
            vertexStart: vertexNum,
            groups: []
          };
          model.objects.push(currObject);
        }
        return currObject;
      }

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        let line = lines[lineIdx];
        const hashIdx = line.indexOf("#");
        if (hashIdx !== -1) line = line.slice(0, hashIdx);
        line = line.trim();
        if (!line) continue;

        const parts = line.split(/\s+/);
        const cmd = parts[0];

        if (cmd === "v") {
          if (parts.length < 4) continue;
          const x = parseFloat(parts[1]);
          const y = parseFloat(parts[2]);
          const z = parseFloat(parts[3]);
          if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) continue;
          model.vertexData.push([x * scale, y * scale, z * scale]);
        } else if (cmd === "vn") {
          if (parts.length < 4) continue;
          const nx = parseFloat(parts[1]);
          const ny = parseFloat(parts[2]);
          const nz = parseFloat(parts[3]);
          if (Number.isNaN(nx) || Number.isNaN(ny) || Number.isNaN(nz)) continue;
          model.normalData.push([nx, ny, nz]);
        } else if (cmd === "vt") {
          if (parts.length < 2) continue;
          const u = parseFloat(parts[1]);
          const v = parts.length >= 3 ? parseFloat(parts[2]) : 0;
          if (Number.isNaN(u) || Number.isNaN(v)) continue;
          model.uvData.push([u, v]);
        } else if (cmd === "o") {
          const objName = line.slice(1).trim() || "<unnamed>";
          currObject = {
            name: objName,
            start: model.indices.length,
            vertexStart: vertexNum,
            groups: []
          };
          model.objects.push(currObject);
        } else if (cmd === "g") {
          const obj = ensureObject("<default>");
          const groupName = line.slice(1).trim() || "<unnamed>";
          const displayName = obj.name === "<default>" ? groupName : (obj.name + "/" + groupName);
          obj.groups.push({
            name: groupName,
            displayName,
            start: model.indices.length,
            vertexStart: vertexNum
          });
        } else if (cmd === "f") {
          if (parts.length < 4) {
            skippedFaces++;
            continue;
          }
          ensureObject("<default>");
          const face = [];
          let valid = true;

          for (let i = 1; i < parts.length; i++) {
            const seg = parts[i].split("/");
            const vi = ObjModel.parseIndex(seg[0], model.vertexData.length);
            if (vi < 0 || vi >= model.vertexData.length) {
              valid = false;
              break;
            }
            let ti = -1;
            let ni = -1;
            if (seg.length >= 2 && seg[1] !== "") {
              ti = ObjModel.parseIndex(seg[1], model.uvData.length);
              if (ti < 0 || ti >= model.uvData.length) ti = -1;
            }
            if (seg.length >= 3 && seg[2] !== "") {
              ni = ObjModel.parseIndex(seg[2], model.normalData.length);
              if (ni < 0 || ni >= model.normalData.length) ni = -1;
            }
            // Keep internal index layout: [vertexIdx, normalIdx, uvIdx]
            face.push([vi, ni, ti]);
          }

          if (!valid || face.length < 3) {
            skippedFaces++;
            continue;
          }

          model.indices.push(face);
          vertexNum += face.length - 2;
        }
        // usemtl, mtllib, s, l etc. are intentionally ignored
      }

      if (skippedFaces > 0) {
        model.warnings.push(`無効なインデックスまたは頂点不足の面を ${skippedFaces} 件スキップしました。`);
      }

      model.fixObjects();
      model.computeBounds();
      return model;
    }

    fixObjects() {
      let end = this.indices.length;
      let vend = this.getTriangleCount();

      for (let i = this.objects.length - 1; i >= 0; --i) {
        const obj = this.objects[i];
        if (!Array.isArray(obj.groups)) {
          obj.groups = [];
        }

        let gend = end;
        let vgend = vend;

        for (let j = obj.groups.length - 1; j >= 0; --j) {
          const g = obj.groups[j];
          g.end = gend;
          g.vertexEnd = vgend;
          gend = g.start;
          vgend = g.vertexStart;
        }

        if (gend > obj.start) {
          obj.groups.unshift({
            name: null,
            displayName: obj.name,
            start: obj.start,
            end: gend,
            vertexStart: obj.vertexStart,
            vertexEnd: vgend
          });
        }

        obj.groups = obj.groups.filter((g) => g.end > g.start && g.vertexEnd > g.vertexStart);
        obj.end = end;
        obj.vertexEnd = vend;
        end = obj.start;
        vend = obj.vertexStart;
      }

      if (end > 0) {
        this.objects.unshift({
          name: "<default>",
          start: 0,
          end,
          vertexStart: 0,
          vertexEnd: vend,
          groups: [
            {
              name: null,
              displayName: "<default>",
              start: 0,
              end,
              vertexStart: 0,
              vertexEnd: vend
            }
          ]
        });
      }

      this.objects = this.objects.filter((obj) => Array.isArray(obj.groups) && obj.groups.length > 0);
    }

    computeBounds() {
      if (this.vertexData.length === 0) {
        this.bounds = {
          min: [0, 0, 0],
          max: [0, 0, 0],
          center: [0, 16, 0],
          size: [0, 0, 0],
          radius: 16
        };
        return;
      }
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const v of this.vertexData) {
        if (v[0] < minX) minX = v[0];
        if (v[1] < minY) minY = v[1];
        if (v[2] < minZ) minZ = v[2];
        if (v[0] > maxX) maxX = v[0];
        if (v[1] > maxY) maxY = v[1];
        if (v[2] > maxZ) maxZ = v[2];
      }
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const sx = maxX - minX;
      const sy = maxY - minY;
      const sz = maxZ - minZ;
      const radius = Math.max(4, Math.hypot(sx, sy, sz) * 0.5);
      this.bounds = {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        center: [cx, cy, cz],
        size: [sx, sy, sz],
        radius
      };
    }

    getTriangleCount() {
      let ret = 0;
      for (const face of this.indices) {
        ret += face.length - 2;
      }
      return ret;
    }

    getVertexCount() {
      return this.getTriangleCount() * 3;
    }

    createTriangles(layer) {
      const array = [];
      for (const face of this.indices) {
        for (let j = 0; j < face.length - 2; j++) {
          array.push(face[0][layer], face[j + 1][layer], face[j + 2][layer]);
        }
      }
      return array;
    }

    createVertexArray(flipX) {
      const array = [];
      const sign = flipX ? -1 : 1;
      const triVerts = this.createTriangles(ObjModel.INDEX_VERTEX);
      for (let i = 0; i < triVerts.length; i++) {
        const v = this.vertexData[triVerts[i]];
        if (v) {
          array.push(v[0] * sign, v[1], v[2]);
        } else {
          array.push(0, 0, 0);
        }
      }
      return array;
    }

    createUVArray() {
      const array = [];
      const triUVs = this.createTriangles(ObjModel.INDEX_UV);
      for (let i = 0; i < triUVs.length; i++) {
        const idx = triUVs[i];
        const uv = idx >= 0 && idx < this.uvData.length ? this.uvData[idx] : null;
        if (uv) {
          array.push(uv[0], 1 - uv[1]);
        } else {
          array.push(0, 0);
        }
      }
      return array;
    }

    createWireframeArray(flipX) {
      const lines = [];
      const sign = flipX ? -1 : 1;
      for (const face of this.indices) {
        const n = face.length;
        for (let i = 0; i < n; i++) {
          const a = this.vertexData[face[i][ObjModel.INDEX_VERTEX]];
          const b = this.vertexData[face[(i + 1) % n][ObjModel.INDEX_VERTEX]];
          if (a && b) {
            lines.push(a[0] * sign, a[1], a[2], b[0] * sign, b[1], b[2]);
          }
        }
      }
      return lines;
    }

    computeFaceNormal(face) {
      if (face.length < 3) return [0, 1, 0];
      const v0 = this.vertexData[face[0][0]];
      const v1 = this.vertexData[face[1][0]];
      const v2 = this.vertexData[face[2][0]];
      if (!v0 || !v1 || !v2) return [0, 1, 0];
      const ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
      const vx = v2[0] - v0[0], vy = v2[1] - v0[1], vz = v2[2] - v0[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-8) {
        nx /= len; ny /= len; nz /= len;
      } else {
        nx = 0; ny = 1; nz = 0;
      }
      return [nx, ny, nz];
    }

    getMinecraftIndices(array, start, end, options) {
      const opts = options || {};
      const quadWorkaround = opts.quadWorkaround !== false;
      const flipWinding = !!opts.flipWinding;

      for (let ix = start; ix < end; ix++) {
        const face = this.indices[ix];
        if (!face || face.length < 3) continue;

        if (quadWorkaround) {
          for (let j = 0; j < face.length - 2; j += 2) {
            let poly;
            if (j !== face.length - 3) {
              poly = [face[0], face[j + 1], face[j + 2], face[j + 3]];
            } else {
              // Keep degenerate duplicate at the tail
              poly = [face[0], face[j + 1], face[j + 2], face[j + 2]];
            }
            if (flipWinding) {
              if (j !== face.length - 3) {
                poly = [poly[0], poly[3], poly[2], poly[1]];
              } else {
                poly = [poly[0], poly[2], poly[1], poly[1]];
              }
            }
            array.push(poly);
          }
        } else {
          if (face.length === 3) {
            const tri = flipWinding ? [face[0], face[2], face[1]] : [face[0], face[1], face[2]];
            array.push(tri);
          } else if (face.length === 4) {
            const quad = flipWinding
              ? [face[0], face[3], face[2], face[1]]
              : [face[0], face[1], face[2], face[3]];
            array.push(quad);
          } else {
            for (let j = 0; j < face.length - 2; j++) {
              const tri = flipWinding
                ? [face[0], face[j + 2], face[j + 1]]
                : [face[0], face[j + 1], face[j + 2]];
              array.push(tri);
            }
          }
        }
      }
    }

    static collectUsedIndexes(indices, type) {
      const set = new Set();
      for (const poly of indices) {
        for (const vert of poly) {
          set.add(vert[type]);
        }
      }
      const arr = Array.from(set);
      arr.sort((a, b) => a - b); // Numeric sort!
      return arr;
    }

    static scaleDownIndices(indices, sourceArr, type) {
      const used = ObjModel.collectUsedIndexes(indices, type);
      const filteredArr = [];
      const map = new Map();
      for (const oldIdx of used) {
        map.set(oldIdx, filteredArr.length);
        filteredArr.push(sourceArr[oldIdx] || [0, 0, 0]);
      }
      for (const poly of indices) {
        for (const vert of poly) {
          vert[type] = map.get(vert[type]);
        }
      }
      return filteredArr;
    }

    static createIndicesCopy(indices) {
      return indices.map((poly) => poly.map((vert) => [vert[0], vert[1], vert[2]]));
    }

    static flipXVec3(arr) {
      return arr.map((v) => [-v[0], v[1], v[2]]);
    }

    exportPolyMesh(indices, options) {
      if (!indices || indices.length === 0) return null;
      const opts = options || {};
      const flipX = opts.flipX !== false;

      const indicesCopy = ObjModel.createIndicesCopy(indices);
      const normalPool = this.normalData.map((n) => [n[0], n[1], n[2]]);
      const uvPool = this.uvData.map((uv) => [uv[0], uv[1]]);
      let fallbackUvIdx = -1;

      for (const poly of indicesCopy) {
        let computedNormalIdx = -1;
        for (const vert of poly) {
          if (vert[ObjModel.INDEX_NORMAL] < 0 || vert[ObjModel.INDEX_NORMAL] >= normalPool.length) {
            if (computedNormalIdx === -1) {
              computedNormalIdx = normalPool.length;
              normalPool.push(this.computeFaceNormal(poly));
            }
            vert[ObjModel.INDEX_NORMAL] = computedNormalIdx;
          }
          if (vert[ObjModel.INDEX_UV] < 0 || vert[ObjModel.INDEX_UV] >= uvPool.length) {
            if (fallbackUvIdx === -1) {
              fallbackUvIdx = uvPool.length;
              uvPool.push([0, 0]);
            }
            vert[ObjModel.INDEX_UV] = fallbackUvIdx;
          }
        }
      }

      const scaledVertexData = ObjModel.scaleDownIndices(indicesCopy, this.vertexData, ObjModel.INDEX_VERTEX);
      const scaledNormalData = ObjModel.scaleDownIndices(indicesCopy, normalPool, ObjModel.INDEX_NORMAL);
      const scaledUvData = ObjModel.scaleDownIndices(indicesCopy, uvPool, ObjModel.INDEX_UV);

      return {
        normalized_uvs: true,
        normals: flipX ? ObjModel.flipXVec3(scaledNormalData) : scaledNormalData,
        positions: flipX ? ObjModel.flipXVec3(scaledVertexData) : scaledVertexData,
        uvs: scaledUvData,
        polys: indicesCopy
      };
    }
  }

  global.ObjModel = ObjModel;
})(window);
