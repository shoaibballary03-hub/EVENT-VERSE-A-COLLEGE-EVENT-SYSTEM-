/* ==========================================================================
   scene3d.js — Event Verse ✦ WebGL 3D Scene (Three.js + Raw WebGL Fallback)
   Hero: Extruded Beveled Iridescent Four-Pointed Star ✦ + Parallax Elements
   Global: Persistent Low-Opacity Floating 3D Layer
   ========================================================================== */
(function (global) {
  'use strict';

  const EV = (global.CES = global.CES || {});

  const THREE_CDN = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js';

  function isLowEndOrReduced() {
    const reduced = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    const saveData = Boolean(conn && conn.saveData);
    const lowCores = navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2;
    return { reduced, lowEnd: saveData || lowCores };
  }

  function loadThreeLibrary() {
    if (global.THREE) return Promise.resolve(global.THREE);
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = THREE_CDN;
      script.async = true;
      script.onload = () => (global.THREE ? resolve(global.THREE) : reject(new Error('THREE unavailable')));
      script.onerror = () => reject(new Error('Three.js CDN unreachable'));
      document.head.appendChild(script);
    });
  }

  /* Build a symmetrical concave 4-pointed star shape with rounded inner curves */
  function createFourPointedStarShape(THREE, outerR, innerR) {
    const shape = new THREE.Shape();
    const c = innerR;
    shape.moveTo(0, outerR);
    shape.quadraticCurveTo(c, c, outerR, 0);
    shape.quadraticCurveTo(c, -c, 0, -outerR);
    shape.quadraticCurveTo(-c, -c, -outerR, 0);
    shape.quadraticCurveTo(-c, c, 0, outerR);
    return shape;
  }

  function createProceduralEnvTexture(THREE, renderer) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, 256, 128);
    grad.addColorStop(0, '#08060C');
    grad.addColorStop(0.28, '#FF2E93');
    grad.addColorStop(0.52, '#201630');
    grad.addColorStop(0.78, '#A855F7');
    grad.addColorStop(1, '#B8FF3C');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 128);

    // Highlight bands for crisp chrome reflections
    ctx.fillStyle = 'rgba(244, 238, 255, 0.35)';
    ctx.fillRect(0, 24, 256, 8);
    ctx.fillStyle = 'rgba(255, 46, 147, 0.4)';
    ctx.fillRect(0, 86, 256, 10);

    const tex = new THREE.CanvasTexture(canvas);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromEquirectangular(tex);
    tex.dispose();
    pmrem.dispose();
    return envRT.texture;
  }

  function createGlowTexture(THREE, colorHex) {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, colorHex);
    grad.addColorStop(0.35, 'rgba(168, 85, 247, 0.32)');
    grad.addColorStop(1, 'rgba(8, 6, 12, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(canvas);
  }

  function initThreeScene(canvas, mode) {
    const THREE = global.THREE;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    const scene = new THREE.Scene();
    scene.environment = createProceduralEnvTexture(THREE, renderer);

    const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 40);
    camera.position.set(0, 0, mode === 'hero' ? 6.4 : 8.5);

    const resize = () => {
      const w = canvas.clientWidth || global.innerWidth;
      const h = canvas.clientHeight || global.innerHeight;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    global.addEventListener('resize', resize, { passive: true });

    // Lighting: Magenta & Lime Rim Lights + Violet Fill
    const ambient = new THREE.AmbientLight(0x201630, 1.4);
    scene.add(ambient);

    const magentaRim = new THREE.DirectionalLight(0xff2e93, 3.6);
    magentaRim.position.set(-5, 3, 4);
    scene.add(magentaRim);

    const limeRim = new THREE.DirectionalLight(0xb8ff3c, 2.9);
    limeRim.position.set(5, -2.5, 3.5);
    scene.add(limeRim);

    const violetTop = new THREE.PointLight(0xa855f7, 4.0, 18);
    violetTop.position.set(0, 4, 2);
    scene.add(violetTop);

    let heroStar = null;
    if (mode === 'hero') {
      const starShape = createFourPointedStarShape(THREE, 1.48, 0.34);
      const extrudeGeom = new THREE.ExtrudeGeometry(starShape, {
        depth: 0.28,
        bevelEnabled: true,
        bevelSegments: 6,
        steps: 2,
        bevelSize: 0.14,
        bevelThickness: 0.16
      });
      extrudeGeom.center();

      const chromeIridescent = new THREE.MeshPhysicalMaterial({
        color: 0x201630,
        metalness: 0.94,
        roughness: 0.08,
        iridescence: 1.0,
        iridescenceIOR: 1.48,
        iridescenceThicknessRange: [180, 620],
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.75
      });

      heroStar = new THREE.Mesh(extrudeGeom, chromeIridescent);
      scene.add(heroStar);

      // Subtle emissive bloom halo behind hero star
      const glowMat = new THREE.SpriteMaterial({
        map: createGlowTexture(THREE, 'rgba(255, 46, 147, 0.55)'),
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        opacity: 0.72
      });
      const glowSprite = new THREE.Sprite(glowMat);
      glowSprite.scale.set(5.4, 5.4, 1);
      glowSprite.position.z = -0.8;
      scene.add(glowSprite);
    }

    // Floating Secondary Elements (mini 4-pointed stars, spheres, rings) at z: -5 to +3
    const floaters = [];
    const miniShape = createFourPointedStarShape(THREE, 0.22, 0.055);
    const miniStarGeo = new THREE.ExtrudeGeometry(miniShape, {
      depth: 0.05,
      bevelEnabled: true,
      bevelSegments: 2,
      bevelSize: 0.02,
      bevelThickness: 0.02
    });
    miniStarGeo.center();

    const sphereGeo = new THREE.SphereGeometry(0.11, 20, 20);
    const ringGeo = new THREE.TorusGeometry(0.18, 0.032, 12, 32);

    const palette = [0xff2e93, 0xa855f7, 0xb8ff3c, 0xffb020, 0xff6b4a];
    const count = mode === 'hero' ? 22 : 16;

    for (let i = 0; i < count; i++) {
      const kind = i % 3;
      const col = palette[i % palette.length];
      const isEmissive = i % 2 === 0;
      const mat = new THREE.MeshStandardMaterial({
        color: col,
        emissive: isEmissive ? col : 0x000000,
        emissiveIntensity: isEmissive ? (mode === 'hero' ? 0.65 : 0.42) : 0,
        metalness: 0.75,
        roughness: 0.22,
        transparent: mode === 'backdrop',
        opacity: mode === 'backdrop' ? 0.45 : 0.95
      });

      const mesh = new THREE.Mesh(
        kind === 0 ? miniStarGeo : kind === 1 ? sphereGeo : ringGeo,
        mat
      );

      const spreadX = mode === 'hero' ? 5.6 : 9.5;
      const spreadY = mode === 'hero' ? 4.4 : 6.2;
      const z = -5 + (i / count) * 7.8; // z: -5 to +2.8
      const baseX = (Math.random() - 0.5) * spreadX * (1 + (5 - z) * 0.12);
      const baseY = (Math.random() - 0.5) * spreadY;

      // Avoid covering center hero star on login
      if (mode === 'hero' && Math.hypot(baseX, baseY) < 1.85 && z > -1.2) {
        mesh.position.set(baseX + (baseX >= 0 ? 2.1 : -2.1), baseY, z);
      } else {
        mesh.position.set(baseX, baseY, z);
      }

      const scale = 0.55 + Math.random() * 0.75;
      mesh.scale.setScalar(scale);
      scene.add(mesh);

      floaters.push({
        mesh,
        originX: mesh.position.x,
        originY: mesh.position.y,
        originZ: z,
        speed: 0.45 + Math.random() * 0.75,
        phase: Math.random() * Math.PI * 2,
        ampX: 0.18 + Math.random() * 0.28,
        ampY: 0.22 + Math.random() * 0.34,
        rotSpeedX: (Math.random() - 0.5) * 0.8,
        rotSpeedY: (Math.random() - 0.5) * 0.9
      });
    }

    // Pointer + Scroll Parallax
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    global.addEventListener(
      'pointermove',
      (e) => {
        pointer.tx = (e.clientX / global.innerWidth - 0.5) * 2;
        pointer.ty = (e.clientY / global.innerHeight - 0.5) * 2;
      },
      { passive: true }
    );

    let isVisible = true;
    let rafId = null;
    const clock = new THREE.Clock();

    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0] ? entries[0].isIntersecting : true;
        if (isVisible && !document.hidden && !rafId) {
          clock.getDelta();
          rafId = requestAnimationFrame(tick);
        }
      },
      { threshold: 0.01 }
    );
    observer.observe(canvas);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isVisible && !rafId) {
        clock.getDelta();
        rafId = requestAnimationFrame(tick);
      }
    });

    function tick() {
      if (document.hidden || !isVisible) {
        rafId = null;
        return;
      }

      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;

      pointer.x += (pointer.tx - pointer.x) * 0.06;
      pointer.y += (pointer.ty - pointer.y) * 0.06;

      if (heroStar) {
        heroStar.rotation.y += dt * 0.42;
        heroStar.rotation.x = Math.sin(t * 0.65) * 0.16 - pointer.y * 0.28;
        heroStar.rotation.z = Math.cos(t * 0.45) * 0.08 + pointer.x * 0.14;
        heroStar.position.y = Math.sin(t * 1.1) * 0.14;
      }

      camera.position.x = pointer.x * (mode === 'hero' ? 0.35 : 0.25);
      camera.position.y = -pointer.y * (mode === 'hero' ? 0.25 : 0.18) - (global.scrollY || 0) * 0.0008;
      camera.lookAt(0, 0, 0);

      for (let i = 0; i < floaters.length; i++) {
        const f = floaters[i];
        const depthFactor = (f.originZ + 5) / 8;
        f.mesh.position.x =
          f.originX + Math.sin(t * f.speed + f.phase) * f.ampX + pointer.x * depthFactor * 0.35;
        f.mesh.position.y =
          f.originY + Math.cos(t * f.speed * 0.85 + f.phase) * f.ampY - pointer.y * depthFactor * 0.25;
        f.mesh.rotation.x += dt * f.rotSpeedX;
        f.mesh.rotation.y += dt * f.rotSpeedY;
      }

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    }

    rafId = requestAnimationFrame(tick);
    return true;
  }

  /* Pure Zero-Dependency Raw WebGL Fallback (runs if CDN is offline) */
  function initRawWebGLFallback(canvas, mode) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
    if (!gl) return false;

    const vsSource = `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      uniform mat4 uProj;
      uniform mat4 uModel;
      varying vec3 vNorm;
      varying vec3 vPos;
      void main() {
        vec4 wp = uModel * vec4(aPos, 1.0);
        vPos = wp.xyz;
        vNorm = normalize(mat3(uModel) * aNorm);
        gl_Position = uProj * wp;
      }
    `;

    const fsSource = `
      precision mediump float;
      varying vec3 vNorm;
      varying vec3 vPos;
      void main() {
        vec3 n = normalize(vNorm);
        vec3 viewDir = normalize(vec3(0.0, 0.0, 4.5) - vPos);
        float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 2.2);
        float rimMag = max(dot(n, normalize(vec3(-1.0, 0.6, 0.5))), 0.0);
        float rimLime = max(dot(n, normalize(vec3(1.0, -0.5, 0.4))), 0.0);
        vec3 base = vec3(0.11, 0.07, 0.18);
        vec3 col = base
          + vec3(1.0, 0.18, 0.58) * (rimMag * 0.9 + fresnel * 0.75)
          + vec3(0.72, 1.0, 0.24) * (rimLime * 0.65)
          + vec3(0.66, 0.33, 0.97) * fresnel * 0.55;
        gl_FragColor = vec4(col, ${mode === 'backdrop' ? '0.45' : '0.96'});
      }
    `;

    function compile(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSource));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSource));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    // Build 3D bipyramidal 4-pointed star mesh
    const verts = [];
    const norms = [];
    const R = mode === 'hero' ? 1.45 : 0.75;
    const r = R * 0.28;
    const zDepth = R * 0.32;
    const pts = [];
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const rad = i % 4 === 0 ? R : i % 4 === 2 ? r : (R + r) * 0.36;
      pts.push([Math.sin(a) * rad, Math.cos(a) * rad]);
    }

    function pushTri(a, b, c) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      verts.push(...a, ...b, ...c);
      norms.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    }

    for (let i = 0; i < steps; i++) {
      const p1 = pts[i];
      const p2 = pts[(i + 1) % steps];
      pushTri([0, 0, zDepth], [p1[0], p1[1], 0], [p2[0], p2[1], 0]);
      pushTri([0, 0, -zDepth], [p2[0], p2[1], 0], [p1[0], p1[1], 0]);
    }

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

    const normBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(norms), gl.STATIC_DRAW);
    const aNorm = gl.getAttribLocation(prog, 'aNorm');
    gl.enableVertexAttribArray(aNorm);
    gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);

    const uProj = gl.getUniformLocation(prog, 'uProj');
    const uModel = gl.getUniformLocation(prog, 'uModel');

    function resize() {
      const dpr = Math.min(global.devicePixelRatio || 1, 2);
      const w = Math.floor((canvas.clientWidth || global.innerWidth) * dpr);
      const h = Math.floor((canvas.clientHeight || global.innerHeight) * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
    }

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    let pointerX = 0, pointerY = 0;
    global.addEventListener('pointermove', (e) => {
      pointerX = (e.clientX / global.innerWidth - 0.5) * 0.5;
      pointerY = (e.clientY / global.innerHeight - 0.5) * 0.5;
    }, { passive: true });

    function draw(ms) {
      if (document.hidden) {
        requestAnimationFrame(draw);
        return;
      }
      resize();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      const t = ms * 0.001;
      const aspect = (canvas.width || 1) / (canvas.height || 1);
      const f = 1 / Math.tan((44 * Math.PI) / 360);
      const near = 0.1, far = 30;
      const proj = new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) / (near - far), -1,
        0, 0, (2 * far * near) / (near - far), 0
      ]);

      const ry = t * 0.55 + pointerX;
      const rx = Math.sin(t * 0.7) * 0.18 - pointerY;
      const cy = Math.cos(ry), sy = Math.sin(ry);
      const cx = Math.cos(rx), sx = Math.sin(rx);
      const model = new Float32Array([
        cy, sx * sy, -cx * sy, 0,
        0, cx, sx, 0,
        sy, -sx * cy, cx * cy, 0,
        0, Math.sin(t * 1.1) * 0.12, -5.2, 1
      ]);

      gl.uniformMatrix4fv(uProj, false, proj);
      gl.uniformMatrix4fv(uModel, false, model);
      gl.drawArrays(gl.TRIANGLES, 0, verts.length / 3);
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
    return true;
  }

  async function mountScene(canvasId, mode = 'backdrop') {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const { reduced, lowEnd } = isLowEndOrReduced();
    const fallbackEl = document.getElementById('login-3d-fallback');

    if (reduced || lowEnd) {
      if (fallbackEl) fallbackEl.classList.add('active');
      canvas.style.display = 'none';
      return;
    }

    try {
      await loadThreeLibrary();
      initThreeScene(canvas, mode);
    } catch {
      const ok = initRawWebGLFallback(canvas, mode);
      if (!ok && fallbackEl) {
        fallbackEl.classList.add('active');
      }
    }
  }

  EV.scene3d = { mountScene };
})(window);
