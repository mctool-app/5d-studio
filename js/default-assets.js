(function (global) {
  "use strict";

  const BASE_BONES = [
    { name: "root", pivot: [0.0, 0.0, 0.0] },
    { name: "body", parent: "waist", pivot: [0.0, 24.0, 0.0] },
    { name: "waist", parent: "root", pivot: [0.0, 12.0, 0.0] },
    { name: "head", parent: "body", pivot: [0.0, 24.0, 0.0] },
    { name: "cape", parent: "body", pivot: [0.0, 24.0, 3.0] },
    { name: "hat", parent: "head", pivot: [0.0, 24.0, 0.0] },
    { name: "leftArm", parent: "body", pivot: [-5.0, 22.0, 0.0] },
    { name: "leftSleeve", parent: "leftArm", pivot: [-5.0, 22.0, 0.0] },
    { name: "leftItem", parent: "leftArm", pivot: [-6.0, 15.0, 1.0] },
    { name: "rightArm", parent: "body", pivot: [5.0, 22.0, 0.0] },
    { name: "rightSleeve", parent: "rightArm", pivot: [5.0, 22.0, 0.0] },
    {
      name: "rightItem",
      parent: "rightArm",
      pivot: [6.0, 15.0, 1.0],
      locators: { lead_hold: [-6.0, 15.0, 1.0] }
    },
    { name: "leftLeg", parent: "root", pivot: [-1.9, 12.0, 0.0] },
    { name: "leftPants", parent: "leftLeg", pivot: [-1.9, 12.0, 0.0] },
    { name: "rightLeg", parent: "root", pivot: [1.9, 12.0, 0.0] },
    { name: "rightPants", parent: "rightLeg", pivot: [1.9, 12.0, 0.0] },
    { name: "jacket", parent: "body", pivot: [0.0, 24.0, 0.0] }
  ];

  function createDefaultBones() {
    return BASE_BONES.map((b) => {
      const copy = {
        name: b.name,
        pivot: [b.pivot[0], b.pivot[1], b.pivot[2]],
        groups: []
      };
      if (b.parent) copy.parent = b.parent;
      if (b.locators) {
        copy.locators = {};
        for (const [k, v] of Object.entries(b.locators)) {
          copy.locators[k] = [v[0], v[1], v[2]];
        }
      }
      return copy;
    });
  }

  function generateUUID() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
      const r = (Math.random() * 16) | 0;
      const v = ch === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function generateDefaultTextureDataUrl() {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, 64, 64);

    function rect(x, y, w, h, color) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    }

    // Palette
    const skin = "#c99770";
    const skinDark = "#b37f59";
    const hair = "#4c3222";
    const hairDark = "#382216";
    const shirt = "#1ca9b5";
    const shirtLight = "#2cc1cd";
    const shirtDark = "#14838d";
    const pants = "#3e4aa0";
    const pantsDark = "#2f387c";
    const shoe = "#5a5a5f";
    const shoeDark = "#424247";
    const hatBand = "#e6a82e";
    const hatTrim = "#c68516";

    // Head base UV (0, 0) 8x8x8
    rect(8, 0, 8, 8, hair); // top
    rect(9, 1, 6, 6, hairDark);
    rect(16, 0, 8, 8, skinDark); // bottom
    rect(0, 8, 8, 8, skin); // right (+X)
    rect(0, 8, 8, 3, hair);
    rect(0, 11, 2, 1, hair);
    rect(8, 8, 8, 8, skin); // front (-Z)
    rect(8, 8, 8, 2, hair);
    rect(8, 10, 1, 1, hair);
    rect(15, 10, 1, 1, hair);
    rect(9, 12, 2, 1, "#ffffff"); // eyes
    rect(10, 12, 1, 1, "#3b479e");
    rect(13, 12, 2, 1, "#ffffff");
    rect(13, 12, 1, 1, "#3b479e");
    rect(11, 13, 2, 1, skinDark); // nose
    rect(10, 14, 4, 1, "#8d583f"); // mouth
    rect(16, 8, 8, 8, skin); // left (-X)
    rect(16, 8, 8, 3, hair);
    rect(22, 11, 2, 1, hair);
    rect(24, 8, 8, 8, hair); // back (+Z)
    rect(24, 14, 8, 2, hairDark);

    // Hat outer layer UV (32, 0) 8x8x8 (transparent cutout headband!)
    rect(32, 10, 8, 2, hatBand);
    rect(40, 10, 8, 2, hatBand);
    rect(48, 10, 8, 2, hatBand);
    rect(56, 10, 8, 2, hatBand);
    rect(40, 11, 8, 1, hatTrim);
    rect(43, 9, 2, 1, "#fff1b8"); // small front emblem

    // Body UV (16, 16) 8x12x4
    rect(20, 16, 8, 4, shirtLight); // top
    rect(22, 16, 4, 2, skin); // neck opening
    rect(28, 16, 8, 4, shirtDark); // bottom
    rect(16, 20, 4, 12, shirtDark); // right (+X)
    rect(20, 20, 8, 12, shirt); // front (-Z)
    rect(22, 20, 4, 1, skin); // collar
    rect(20, 20, 8, 2, shirtLight);
    rect(20, 30, 8, 2, pants); // waist hem
    rect(28, 20, 4, 12, shirtDark); // left (-X)
    rect(32, 20, 8, 12, shirt); // back (+Z)
    rect(32, 30, 8, 2, pantsDark);

    // Right arm UV (40, 16) 4x12x4
    rect(44, 16, 4, 4, shirtLight); // top
    rect(48, 16, 4, 4, skinDark); // bottom
    for (const sx of [40, 44, 48, 52]) {
      rect(sx, 20, 4, 5, shirt);
      rect(sx, 20, 4, 1, shirtLight);
      rect(sx, 24, 4, 1, shirtDark);
      rect(sx, 25, 4, 7, skin);
    }

    // Left arm UV (32, 48) 4x12x4
    rect(36, 48, 4, 4, shirtLight);
    rect(40, 48, 4, 4, skinDark);
    for (const sx of [32, 36, 40, 44]) {
      rect(sx, 52, 4, 5, shirt);
      rect(sx, 52, 4, 1, shirtLight);
      rect(sx, 56, 4, 1, shirtDark);
      rect(sx, 57, 4, 7, skin);
    }

    // Right leg UV (0, 16) 4x12x4
    rect(4, 16, 4, 4, pantsDark);
    rect(8, 16, 4, 4, shoeDark);
    for (const sx of [0, 4, 8, 12]) {
      rect(sx, 20, 4, 10, pants);
      rect(sx, 29, 4, 1, pantsDark);
      rect(sx, 30, 4, 2, shoe);
    }

    // Left leg UV (16, 48) 4x12x4
    rect(20, 48, 4, 4, pantsDark);
    rect(24, 48, 4, 4, shoeDark);
    for (const sx of [16, 20, 24, 28]) {
      rect(sx, 52, 4, 10, pants);
      rect(sx, 61, 4, 1, pantsDark);
      rect(sx, 62, 4, 2, shoe);
    }

    return canvas.toDataURL("image/png");
  }

  function buildBoxObjPart(name, x0, y0, z0, x1, y1, z1, u, v, w, h, d, state) {
    const texW = 64;
    const texH = 64;
    const lines = [`o ${name}`];

    function pushQuad(verts, norm, px0, py0, px1, py1) {
      const vBase = state.vCount;
      const vtBase = state.vtCount;
      const vnBase = state.vnCount;

      for (const p of verts) {
        lines.push(`v ${p[0]} ${p[1]} ${p[2]}`);
      }
      state.vCount += 4;

      const u0 = px0 / texW;
      const u1 = px1 / texW;
      const vTop = 1 - py0 / texH;
      const vBot = 1 - py1 / texH;
      // Order matches CCW bottom-left, bottom-right, top-right, top-left
      lines.push(`vt ${u0.toFixed(6)} ${vBot.toFixed(6)}`);
      lines.push(`vt ${u1.toFixed(6)} ${vBot.toFixed(6)}`);
      lines.push(`vt ${u1.toFixed(6)} ${vTop.toFixed(6)}`);
      lines.push(`vt ${u0.toFixed(6)} ${vTop.toFixed(6)}`);
      state.vtCount += 4;

      lines.push(`vn ${norm[0]} ${norm[1]} ${norm[2]}`);
      state.vnCount += 1;

      const n = vnBase + 1;
      lines.push(
        `f ${vBase + 1}/${vtBase + 1}/${n} ${vBase + 2}/${vtBase + 2}/${n} ${vBase + 3}/${vtBase + 3}/${n} ${vBase + 4}/${vtBase + 4}/${n}`
      );
    }

    // Front (-Z)
    pushQuad(
      [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
      [0, 0, -1],
      u + d, v + d, u + d + w, v + d + h
    );
    // Back (+Z)
    pushQuad(
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
      [0, 0, 1],
      u + d + w + d, v + d, u + d + w + d + w, v + d + h
    );
    // Viewer left / character right (+X)
    pushQuad(
      [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]],
      [1, 0, 0],
      u, v + d, u + d, v + d + h
    );
    // Viewer right / character left (-X)
    pushQuad(
      [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
      [-1, 0, 0],
      u + d + w, v + d, u + d + w + d, v + d + h
    );
    // Top (+Y)
    pushQuad(
      [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]],
      [0, 1, 0],
      u + d, v, u + d + w, v + d
    );
    // Bottom (-Y)
    pushQuad(
      [[x1, y0, z1], [x0, y0, z1], [x0, y0, z0], [x1, y0, z0]],
      [0, -1, 0],
      u + d + w, v, u + d + w + w, v + d
    );

    return lines.join("\n");
  }

  function generateDefaultObj() {
    const state = { vCount: 0, vtCount: 0, vnCount: 0 };
    const parts = [
      "# Skin Studio Default Model (Front: -Z)",
      buildBoxObjPart("head", -4, 24, -4, 4, 32, 4, 0, 0, 8, 8, 8, state),
      buildBoxObjPart("hat", -4.5, 23.5, -4.5, 4.5, 32.5, 4.5, 32, 0, 8, 8, 8, state),
      buildBoxObjPart("body", -4, 12, -2, 4, 24, 2, 16, 16, 8, 12, 4, state),
      buildBoxObjPart("rightArm", 4, 12, -2, 8, 24, 2, 40, 16, 4, 12, 4, state),
      buildBoxObjPart("leftArm", -8, 12, -2, -4, 24, 2, 32, 48, 4, 12, 4, state),
      buildBoxObjPart("rightLeg", 0, 0, -2, 4, 12, 2, 0, 16, 4, 12, 4, state),
      buildBoxObjPart("leftLeg", -4, 0, -2, 0, 12, 2, 16, 48, 4, 12, 4, state)
    ];
    return parts.join("\n");
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("画像の読み込みに失敗しました。"));
      img.src = url;
    });
  }

  async function imageToPngBytes(img) {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width || 64;
    canvas.height = img.naturalHeight || img.height || 64;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error("PNG変換に失敗しました。"));
      }, "image/png");
    });
    const buf = await blob.arrayBuffer();
    return new Uint8Array(buf);
  }

  global.DefaultAssets = {
    createDefaultBones,
    generateUUID,
    generateDefaultTextureDataUrl,
    generateDefaultObj,
    loadImage,
    imageToPngBytes
  };
})(window);
