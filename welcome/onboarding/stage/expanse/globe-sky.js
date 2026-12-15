// What's round the globe, in its own look: all dots and light, blue to violet, in
// the globe's own 3D scene, so the camera's flight moves through them (the
// near ones slide past the far ones: parallax).
//
//   stars      a deep field of points, twinkling
//   (the nebulae are a static CSS layer behind the canvas: globe.css)
//   plexus     points drifting round the globe, linked by faint lines when
//              they come near each other
//   rings      two dotted orbit rings at a tilt, a light running round each
//   arcs       arcs of light leaping between places on the globe, as dots
//   graticule  faint dotted lines of latitude and longitude on the globe
//   halo       a wide atmosphere round it
//
// window.GlobeSky(T, { scene, spin, uniforms, rand, landDot }) adds them and
// returns { scale(r), update(t, camera, form), dispose() }. `uniforms` are the
// globe's (uTime, uPx); `spin` turns with the globe.
(() => {
  const VIOLET = [0.72, 0.52, 1.0],
    BLUE = [0.45, 0.6, 1.0];
  const glow = (T) => ({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: T.AdditiveBlending,
    premultipliedAlpha: true,
  });

  // Points with their own size, brightness, colour (0 blue … 1 violet) and twinkle.
  const POINT_VERT = `
    attribute float aSize;
    attribute float aBright;
    attribute float aHue;
    attribute float aSeed;
    uniform float uTime, uPx, uFade, uTw;
    varying float vA;
    varying float vHue;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float tw = 1.0 - uTw + uTw * (0.5 + 0.5 * sin(uTime * (0.4 + aSeed * 1.7) + aSeed * 50.0));
      // Too near the lens: gone, rather than a blot.
      float near = smoothstep(0.35, 1.2, -mv.z);
      vA = aBright * tw * uFade * near;
      vHue = aHue;
      gl_PointSize = max(1.0, aSize * uPx * (4.6 / -mv.z));
    }`;
  const POINT_FRAG = `
    varying float vA;
    varying float vHue;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      float a = pow(clamp(1.0 - d, 0.0, 1.0), 1.8) * vA;
      vec3 c = mix(vec3(${BLUE.join(",")}), vec3(${VIOLET.join(",")}), vHue);
      gl_FragColor = vec4(c * a, a * 0.8);
    }`;

  function points(T, n, place, opts, uniforms) {
    const pos = new Float32Array(n * 3),
      size = new Float32Array(n),
      bright = new Float32Array(n),
      hue = new Float32Array(n),
      seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = place(i);
      pos.set(p.at, i * 3);
      size[i] = p.size;
      bright[i] = p.bright;
      hue[i] = p.hue;
      seed[i] = p.seed;
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(pos, 3));
    geo.setAttribute("aSize", new T.BufferAttribute(size, 1));
    geo.setAttribute("aBright", new T.BufferAttribute(bright, 1));
    geo.setAttribute("aHue", new T.BufferAttribute(hue, 1));
    geo.setAttribute("aSeed", new T.BufferAttribute(seed, 1));
    const u = {
      uTime: uniforms.uTime,
      uPx: uniforms.uPx,
      uFade: { value: 0 },
      uTw: { value: opts.twinkle ?? 0.5 },
    };
    const mat = new T.ShaderMaterial({
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      uniforms: u,
      ...glow(T),
    });
    const obj = new T.Points(geo, mat);
    obj.frustumCulled = false;
    obj.renderOrder = opts.order ?? -5;
    return { obj, geo, mat, u };
  }

  // A soft round glow on a quad that faces the camera.
  const GLOW_VERT = `
    varying vec2 vUv;
    void main() {
      vUv = uv * 2.0 - 1.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  const GLOW_FRAG = `
    uniform vec3 uColour;
    uniform float uAlpha, uInner;
    varying vec2 vUv;
    void main() {
      float r = length(vUv);
      // From uInner (the globe's edge, for the halo) out to the quad's edge.
      float a = r < uInner ? smoothstep(uInner * 0.9, uInner, r) * 0.6 : pow(clamp(1.0 - (r - uInner) / (1.0 - uInner), 0.0, 1.0), 3.0) * 0.6;
      a *= uAlpha;
      gl_FragColor = vec4(uColour * a, a * 0.8);
    }`;
  function glowQuad(T, size, colour, alpha, inner = 0) {
    const mat = new T.ShaderMaterial({
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      uniforms: {
        uColour: { value: new T.Vector3(...colour) },
        uAlpha: { value: 0 },
        uInner: { value: inner },
        base: { value: alpha },
      },
      ...glow(T),
    });
    const mesh = new T.Mesh(new T.PlaneGeometry(size, size), mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  window.GlobeSky = (T, { scene, spin, uniforms, rand, landDot }) => {
    const parts = [];
    const sphere = (i, k, rMin, rMax) => {
      const u = rand(i, k) * 2 - 1,
        a = rand(i, k + 1) * Math.PI * 2,
        r = rMin + (rMax - rMin) * rand(i, k + 2);
      const s = Math.sqrt(1 - u * u);
      return [Math.cos(a) * s * r, u * r, Math.sin(a) * s * r];
    };

    // Stars: far, in world space (they don't scale with the globe).
    const stars = points(
      T,
      2200,
      (i) => ({
        at: sphere(i, 11, 9, 24),
        size: 0.5 + 1.6 * rand(i, 15) ** 3,
        bright: 0.25 + 0.8 * rand(i, 16) ** 2,
        hue: rand(i, 17),
        seed: rand(i, 18),
      }),
      { twinkle: 0.6, order: -9 },
      uniforms,
    );
    scene.add(stars.obj);
    parts.push(stars);

    // Nebulae: not here. Vast quads facing the camera cost a lot of fill
    // for a soft glow; they're a static layer behind the globe's canvas
    // instead (.globe-nebula, globe.css).
    const nebulae = [];

    // The halo: an atmosphere round the globe, from its edge outwards.
    const halo = glowQuad(T, 2.9, [0.55, 0.45, 1.0], 0.5, 1 / 1.45);
    halo.renderOrder = -4;
    scene.add(halo);

    // The plexus: points drifting round the globe, linked when near.
    const P = 70,
      LINK = 1.35;
    const nodes = Array.from({ length: P }, (_, i) => ({
      base: sphere(i, 31, 1.9, 3.6),
      seed: rand(i, 35),
      at: [0, 0, 0],
    }));
    const plexDots = points(
      T,
      P,
      (i) => ({
        at: nodes[i].base,
        size: 1.4 + 1.6 * rand(i, 36),
        bright: 0.5 + 0.4 * rand(i, 37),
        hue: rand(i, 38),
        seed: rand(i, 39),
      }),
      { twinkle: 0.3, order: -6 },
      uniforms,
    );
    scene.add(plexDots.obj);
    parts.push(plexDots);
    const MAXL = 260;
    const linePos = new Float32Array(MAXL * 6),
      lineCol = new Float32Array(MAXL * 8);
    const lineGeo = new T.BufferGeometry();
    lineGeo.setAttribute(
      "position",
      new T.BufferAttribute(linePos, 3).setUsage(T.DynamicDrawUsage),
    );
    lineGeo.setAttribute(
      "color",
      new T.BufferAttribute(lineCol, 4).setUsage(T.DynamicDrawUsage),
    );
    const lineMat = new T.ShaderMaterial({
      vertexShader: `attribute vec4 color; varying vec4 vC; void main() { vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uFade; varying vec4 vC; void main() { float a = vC.a * uFade; gl_FragColor = vec4(vC.rgb * a, a * 0.8); }`,
      uniforms: { uFade: { value: 0 } },
      ...glow(T),
    });
    const lines = new T.LineSegments(lineGeo, lineMat);
    lines.frustumCulled = false;
    lines.renderOrder = -7;
    scene.add(lines);

    // Orbit rings: dotted, at a tilt, turning, a light running round each.
    const ringGroup = new T.Group();
    scene.add(ringGroup);
    const rings = [
      { r: 1.32, tiltX: 1.2, tiltZ: 0.35, speed: 0.05, n: 260 },
      { r: 1.58, tiltX: 1.38, tiltZ: -0.55, speed: -0.035, n: 320 },
    ].map((def, k) => {
      const g = new T.Group();
      g.rotation.set(def.tiltX, 0, def.tiltZ);
      const ring = points(
        T,
        def.n,
        (i) => {
          const a = (i / def.n) * Math.PI * 2;
          return {
            at: [Math.cos(a) * def.r, Math.sin(a) * def.r, 0],
            size: 1.0,
            bright: 0.45,
            hue: k ? 0.85 : 0.3,
            seed: rand(i, 41 + k),
          };
        },
        { twinkle: 0.2, order: -3 },
        uniforms,
      );
      const sat = points(
        T,
        1,
        () => ({
          at: [def.r, 0, 0],
          size: 4.5,
          bright: 1.4,
          hue: k ? 0.9 : 0.4,
          seed: 0.5,
        }),
        { twinkle: 0.1, order: -2 },
        uniforms,
      );
      const satHolder = new T.Group();
      satHolder.add(sat.obj);
      g.add(ring.obj, satHolder);
      ringGroup.add(g);
      parts.push(ring, sat);
      return { g, def, satHolder };
    });

    // The graticule: faint dotted parallels and meridians, on the globe.
    const grat = [];
    for (let m = 0; m < 12; m++) {
      const lon = (m / 12) * Math.PI * 2;
      for (let j = 1; j < 90; j++) {
        const lat = -Math.PI / 2 + (j / 90) * Math.PI;
        grat.push([
          Math.cos(lat) * Math.sin(lon) * 1.004,
          Math.sin(lat) * 1.004,
          Math.cos(lat) * Math.cos(lon) * 1.004,
        ]);
      }
    }
    for (const latDeg of [-60, -30, 0, 30, 60]) {
      const lat = (latDeg * Math.PI) / 180;
      for (let j = 0; j < 180; j++) {
        const lon = (j / 180) * Math.PI * 2;
        grat.push([
          Math.cos(lat) * Math.sin(lon) * 1.004,
          Math.sin(lat) * 1.004,
          Math.cos(lat) * Math.cos(lon) * 1.004,
        ]);
      }
    }
    const graticule = points(
      T,
      grat.length,
      (i) => ({
        at: grat[i],
        size: 0.55,
        bright: 0.2,
        hue: 0.6,
        seed: rand(i, 51),
      }),
      { twinkle: 0, order: -1 },
      uniforms,
    );
    spin.add(graticule.obj);
    parts.push(graticule);

    // Arcs: dots along great circles between places on the globe, lifted off
    // it, a bright head running along each with a fading trail.
    const A = 5,
      D = 70;
    const arcPos = new Float32Array(A * D * 3),
      arcU = new Float32Array(A * D),
      arcI = new Float32Array(A * D);
    for (let a = 0; a < A; a++)
      for (let j = 0; j < D; j++) {
        arcU[a * D + j] = j / (D - 1);
        arcI[a * D + j] = a;
      }
    const arcGeo = new T.BufferGeometry();
    arcGeo.setAttribute(
      "position",
      new T.BufferAttribute(arcPos, 3).setUsage(T.DynamicDrawUsage),
    );
    arcGeo.setAttribute("aU", new T.BufferAttribute(arcU, 1));
    arcGeo.setAttribute("aI", new T.BufferAttribute(arcI, 1));
    const arcU2 = {
      uTime: uniforms.uTime,
      uPx: uniforms.uPx,
      uFade: { value: 0 },
      uHead: { value: new Array(A).fill(-1) },
    };
    const arcMat = new T.ShaderMaterial({
      vertexShader: `
        attribute float aU;
        attribute float aI;
        uniform float uHead[${A}];
        uniform float uPx, uFade;
        varying float vA;
        varying float vU;
        void main() {
          float head = 0.0;
          for (int i = 0; i < ${A}; i++) if (abs(aI - float(i)) < 0.5) head = uHead[i];
          float behind = head - aU;
          float trail = behind >= 0.0 ? exp(-behind * 5.0) : 0.0;
          float tip = exp(-pow(behind / 0.025, 2.0));
          vA = (trail * 0.8 + tip * 1.6) * uFade * step(0.0, head);
          vU = aU;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (1.7 + tip * 4.5) * uPx * (4.6 / -mv.z);
        }`,
      fragmentShader: `
        varying float vA;
        varying float vU;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(clamp(1.0 - d, 0.0, 1.0), 1.6) * vA;
          vec3 c = mix(vec3(${BLUE.join(",")}), vec3(0.95, 0.9, 1.0), clamp(vA - 0.6, 0.0, 1.0));
          gl_FragColor = vec4(c * a, a * 0.8);
        }`,
      uniforms: arcU2,
      ...glow(T),
    });
    const arcs = new T.Points(arcGeo, arcMat);
    arcs.frustumCulled = false;
    spin.add(arcs);
    const arcState = Array.from({ length: A }, (_, a) => ({
      t0: -1,
      dur: 2.6,
      wait: 0.4 + a * 0.9,
    }));
    let arcSeed = 1;
    function launchArc(a, t) {
      const p = landDot(arcSeed++),
        q = landDot(arcSeed++ * 7);
      const dot = Math.max(
        -1,
        Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]),
      );
      const om = Math.acos(dot) || 1e-3;
      const lift = 0.06 + 0.2 * (om / Math.PI);
      for (let j = 0; j < D; j++) {
        const u = j / (D - 1);
        const s1 = Math.sin((1 - u) * om) / Math.sin(om),
          s2 = Math.sin(u * om) / Math.sin(om);
        const r = 1.005 + Math.sin(Math.PI * u) * lift;
        arcPos.set(
          [
            (p[0] * s1 + q[0] * s2) * r,
            (p[1] * s1 + q[1] * s2) * r,
            (p[2] * s1 + q[2] * s2) * r,
          ],
          (a * D + j) * 3,
        );
      }
      arcGeo.attributes.position.needsUpdate = true;
      arcState[a] = {
        t0: t,
        dur: 2.2 + 1.4 * Math.random(),
        wait: 0.6 + 2.2 * Math.random(),
      };
    }

    const all = [
      stars,
      plexDots,
      graticule,
      ...parts.filter((p) => p !== stars && p !== plexDots && p !== graticule),
    ];
    let scaleR = 1;
    return {
      /** The globe's radius in the scene: what's round it scales with it. */
      scale(r) {
        scaleR = r;
        halo.scale.setScalar(r);
        ringGroup.scale.setScalar(r);
        lines.scale.setScalar(r);
        plexDots.obj.scale.setScalar(r);
      },
      update(t, camera, form) {
        // The stars are a shell 9 to 24 out. When the camera goes further
        // than 6 from the middle (the globe's loading orbit), the
        // shell comes along, so the camera stays inside it: the stars keep
        // their parallax up close and don't rush past far out.
        const cd = camera.position.length();
        stars.obj.position
          .copy(camera.position)
          .multiplyScalar(cd > 6 ? 1 - 6 / cd : 0);
        const fade = Math.max(0, Math.min(1, form * 1.3 - 0.2));
        for (const p of all) p.u.uFade.value = fade;
        lineMat.uniforms.uFade.value = fade;
        arcU2.uFade.value = Math.max(0, form * 2 - 1);
        for (const n of nebulae) {
          n.quaternion.copy(camera.quaternion);
          n.material.uniforms.uAlpha.value =
            n.material.uniforms.base.value * fade;
        }
        halo.quaternion.copy(camera.quaternion);
        halo.material.uniforms.uAlpha.value = 0.32 * fade;
        // The rings turn; their lights run round.
        for (const r of rings) {
          r.g.rotation.y = t * r.def.speed;
          r.satHolder.rotation.z = t * r.def.speed * 9;
        }
        // The plexus drifts; near pairs are linked, fainter the longer.
        const pos = plexDots.geo.attributes.position.array;
        for (let i = 0; i < P; i++) {
          const n = nodes[i];
          const w = t * (0.05 + n.seed * 0.07) + n.seed * 20;
          n.at[0] = n.base[0] + Math.sin(w) * 0.35;
          n.at[1] = n.base[1] + Math.cos(w * 1.3) * 0.3;
          n.at[2] = n.base[2] + Math.sin(w * 0.7) * 0.35;
          pos[i * 3] = n.at[0];
          pos[i * 3 + 1] = n.at[1];
          pos[i * 3 + 2] = n.at[2];
        }
        plexDots.geo.attributes.position.needsUpdate = true;
        let L = 0;
        for (let i = 0; i < P && L < MAXL; i++)
          for (let j = i + 1; j < P && L < MAXL; j++) {
            const a = nodes[i].at,
              b = nodes[j].at;
            const dx = a[0] - b[0],
              dy = a[1] - b[1],
              dz = a[2] - b[2];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > LINK * LINK) continue;
            const k = (1 - Math.sqrt(d2) / LINK) * 0.32;
            linePos.set(a, L * 6);
            linePos.set(b, L * 6 + 3);
            const c = (nodes[i].seed + nodes[j].seed) / 2;
            const col = [
              BLUE[0] + (VIOLET[0] - BLUE[0]) * c,
              BLUE[1] + (VIOLET[1] - BLUE[1]) * c,
              BLUE[2] + (VIOLET[2] - BLUE[2]) * c,
              k,
            ];
            lineCol.set(col, L * 8);
            lineCol.set(col, L * 8 + 4);
            L++;
          }
        lineGeo.setDrawRange(0, L * 2);
        lineGeo.attributes.position.needsUpdate = true;
        lineGeo.attributes.color.needsUpdate = true;
        // Arcs: each runs, rests, and leaps again somewhere else.
        for (let a = 0; a < A; a++) {
          const s = arcState[a];
          if (s.t0 < 0 || t - s.t0 > s.dur + s.wait) {
            if (form >= 1) launchArc(a, t);
            else arcU2.uHead.value[a] = -1;
            continue;
          }
          arcU2.uHead.value[a] = ((t - s.t0) / s.dur) * 1.35;
        }
        void scaleR;
      },
      dispose() {
        for (const p of all) {
          p.geo.dispose();
          p.mat.dispose();
        }
        for (const n of nebulae) {
          n.geometry.dispose();
          n.material.dispose();
        }
        halo.geometry.dispose();
        halo.material.dispose();
        lineGeo.dispose();
        lineMat.dispose();
        arcGeo.dispose();
        arcMat.dispose();
      },
    };
  };
})();
