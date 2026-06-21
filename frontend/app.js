(function () {
  "use strict";

  const HYDRATION_LEVELS = {
    park: "L1_ENV_CLAY",
    building: "L2_BUILDING_XRAY",
    floor: "L3_FLOOR_EXPLODED",
    asset: "L4_ASSET_INSTANCED",
    telemetry: "L5_DOM_OVERLAY",
  };

  const FactoryCoreSchema = {
    projectName: "通用轻量化工业园区",
    renderPolicy: {
      preferred: "WebGPU",
      fallback: "WebGL",
      modelStrategy: "zero-manual-modeling",
      dynamicText: "DOM_OVERLAY_ONLY",
    },
    layers: {
      level1_Env: { name: "园区宏观", type: "3DGS_Clay_Placeholder", src: "cad-or-splat-placeholder" },
      level2_Build: { name: "厂房单体", type: "XRay_Shader", highlightColor: 0x63e3eb },
      level3_Floor: { name: "楼层剖切", type: "Clipping_Box", transition: "exploded" },
      level4_Asset: { name: "海量设备", type: "InstancedMesh_Driver", sourceFile: "device_box.glb" },
      level5_Data: { name: "实时数据", type: "DOM_Overlay", update: "no-webgl-repaint" },
    },
    sites: [{ id: "PARK-GENERIC", name: "跨行业示范园区", position: [0, 0, 0] }],
    buildings: [
      { id: "B01", name: "一号联合厂房", stage: "front", position: [-9, 0, -2], size: [8, 3.8, 7], floors: 2 },
      { id: "B02", name: "二号生产厂房", stage: "middle", position: [1, 0, 0], size: [10, 4.2, 7.5], floors: 3 },
      { id: "B03", name: "三号后处理厂房", stage: "back", position: [11, 0, 1], size: [7, 3.2, 6], floors: 2 },
    ],
    lines: [
      { id: "LINE-FRONT", buildingId: "B01", name: "前道工艺线", stage: "front", count: 64, type: "FORMATION_CABINET" },
      { id: "LINE-MID", buildingId: "B02", name: "中道装配线", stage: "middle", count: 96, type: "ASSEMBLY_CELL" },
      { id: "LINE-BACK", buildingId: "B03", name: "后道检测线", stage: "back", count: 48, type: "TEST_STATION" },
    ],
    assets: [],
  };

  const state = {
    schema: FactoryCoreSchema,
    selected: null,
    hydratedBuildings: new Set(),
    activeStages: new Set(["front", "middle", "back"]),
    telemetry: new Map(),
    labels: new Map(),
    labelMode: "focus",
    selectedAssetId: null,
    instancedBatches: [],
    pickTargets: [],
    lastFrameAt: performance.now(),
    frameCounter: 0,
    fpsTimer: performance.now(),
    demoTimer: null,
  };

  const dom = {
    shell: document.getElementById("app-shell"),
    overlayRoot: document.getElementById("overlay-root"),
    rendererMode: document.getElementById("renderer-mode"),
    fps: document.getElementById("fps-value"),
    drawCalls: document.getElementById("draw-calls"),
    mqttStatus: document.getElementById("mqtt-status"),
    selectedCard: document.getElementById("selected-card"),
    cadPlate: document.getElementById("cad-plate"),
    countBuilding: document.getElementById("count-building"),
    countLine: document.getElementById("count-line"),
    countDevice: document.getElementById("count-device"),
    assetFile: document.getElementById("asset-file"),
    cadFile: document.getElementById("cad-file"),
    modelFile: document.getElementById("model-file"),
    modelStatus: document.getElementById("model-status"),
    detailDrawer: document.getElementById("detail-drawer"),
    drawerToggle: document.getElementById("drawer-toggle"),
    detailKind: document.getElementById("detail-kind"),
    detailTitle: document.getElementById("detail-title"),
    detailSubtitle: document.getElementById("detail-subtitle"),
    paramGrid: document.getElementById("param-grid"),
    loadDemo: document.getElementById("load-demo"),
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x071013);
  scene.fog = new THREE.Fog(0x071013, 32, 92);

  const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.1, 900);
  camera.position.set(18, 15, 22);

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: "high-performance",
  });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.localClippingEnabled = true;
  dom.shell.prepend(renderer.domElement);

  if (navigator.gpu) {
    dom.rendererMode.textContent = "WebGL fallback / WebGPU ready";
    dom.rendererMode.className = "good";
  } else {
    dom.rendererMode.textContent = "WebGL fallback";
  }

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.target.set(0, 1.2, 0);
  controls.maxPolarAngle = Math.PI / 2.08;
  controls.minDistance = 9;
  controls.maxDistance = 58;
  controls.update();

  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = 0.25;
  raycaster.params.Line.threshold = 0.25;
  const pointer = new THREE.Vector2();
  const tmpMatrix = new THREE.Matrix4();
  const tmpVector = new THREE.Vector3();
  const tmpVectorB = new THREE.Vector3();
  const frustum = new THREE.Frustum();
  const projScreenMatrix = new THREE.Matrix4();

  const groups = {
    env: new THREE.Group(),
    buildings: new THREE.Group(),
    floors: new THREE.Group(),
    assets: new THREE.Group(),
    lod: new THREE.Group(),
  };

  Object.values(groups).forEach((group) => scene.add(group));

  initLighting();
  buildEnvironmentClayPointCloud();
  buildCadFootprint();
  buildBuildings();
  buildInstancedAssetsFromSchema(FactoryCoreSchema);
  buildLodProductionLines();
  bindUi();
  connectMqtt();
  updateCounters();
  animate();

  function initLighting() {
    scene.add(new THREE.HemisphereLight(0xdffbff, 0x15282c, 1.9));

    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(18, 22, 9);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x63e3eb, 0.8);
    rim.position.set(-18, 12, -16);
    scene.add(rim);
  }

  function buildEnvironmentClayPointCloud() {
    const count = 1800;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color();

    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 12 + Math.random() * 28;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const y = Math.random() * 2.4 + Math.sin(x * 0.14) * 0.3 + Math.cos(z * 0.13) * 0.25;

      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      color.setHSL(0.52, 0.25, 0.58 + Math.random() * 0.18);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: 0.055,
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    );
    points.userData = { level: HYDRATION_LEVELS.park, kind: "3DGS clay placeholder" };
    groups.env.add(points);
  }

  function buildCadFootprint() {
    const grid = new THREE.GridHelper(42, 42, 0x2a5f66, 0x163238);
    grid.position.y = -0.01;
    groups.env.add(grid);

    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 30),
      new THREE.MeshBasicMaterial({
        color: 0x0b1c20,
        transparent: true,
        opacity: 0.58,
        side: THREE.DoubleSide,
      }),
    );
    plate.rotation.x = -Math.PI / 2;
    plate.userData = { level: HYDRATION_LEVELS.park, kind: "CAD floor plate" };
    groups.env.add(plate);

    const roadMat = new THREE.MeshBasicMaterial({ color: 0x16383f, transparent: true, opacity: 0.8 });
    [
      { size: [42, 0.04, 1.15], pos: [0, 0.02, -9.4] },
      { size: [1.15, 0.04, 29], pos: [-16.4, 0.025, 0] },
      { size: [1.15, 0.04, 29], pos: [16.4, 0.025, 0] },
    ].forEach((road) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(road.size[0], road.size[1], road.size[2]), roadMat);
      mesh.position.set(road.pos[0], road.pos[1], road.pos[2]);
      groups.env.add(mesh);
    });
  }

  function buildBuildings() {
    groups.buildings.clear();
    state.pickTargets = state.pickTargets.filter((target) => target.userData.kind !== "building");

    const normalMat = new THREE.MeshStandardMaterial({
      color: 0xd7dddf,
      roughness: 0.78,
      metalness: 0.05,
      transparent: true,
      opacity: 0.92,
    });

    FactoryCoreSchema.buildings.forEach((building) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(building.size[0], building.size[1], building.size[2]),
        normalMat.clone(),
      );
      mesh.position.set(building.position[0], building.size[1] / 2, building.position[2]);
      mesh.userData = {
        pickable: true,
        kind: "building",
        assetId: building.id,
        name: building.name,
        stage: building.stage,
        originalMaterial: mesh.material,
      };

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry),
        new THREE.LineBasicMaterial({ color: 0x9adce0, transparent: true, opacity: 0.42 }),
      );
      mesh.add(edges);
      groups.buildings.add(mesh);
      state.pickTargets.push(mesh);
    });
  }

  function hydrateBuilding(buildingId) {
    if (state.hydratedBuildings.has(buildingId)) return;

    const building = FactoryCoreSchema.buildings.find((item) => item.id === buildingId);
    if (!building) return;

    state.hydratedBuildings.add(buildingId);
    const floorHeight = building.size[1] / building.floors;

    for (let i = 0; i < building.floors; i += 1) {
      const floor = new THREE.Mesh(
        new THREE.BoxGeometry(building.size[0] * 0.92, 0.08, building.size[2] * 0.92),
        new THREE.MeshBasicMaterial({
          color: i === 0 ? 0xf2c66d : 0x63e3eb,
          transparent: true,
          opacity: 0.5,
          clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, -1, 0), building.size[1] + 0.1)],
        }),
      );
      floor.position.set(
        building.position[0],
        0.22 + i * floorHeight + i * 0.32,
        building.position[2],
      );
      floor.userData = {
        pickable: true,
        kind: "floor",
        assetId: `${building.id}-F${i + 1}`,
        name: `${building.name} / F${i + 1}`,
        stage: building.stage,
      };
      groups.floors.add(floor);
      state.pickTargets.push(floor);
    }
  }

  function buildInstancedAssetsFromSchema(schema) {
    const generated = [];
    schema.lines.forEach((line) => {
      const building = schema.buildings.find((item) => item.id === line.buildingId);
      if (!building) return;

      const columns = Math.ceil(Math.sqrt(line.count));
      const spacingX = building.size[0] / Math.max(columns, 1);
      const spacingZ = building.size[2] / Math.max(Math.ceil(line.count / columns), 1);

      for (let i = 0; i < line.count; i += 1) {
        const row = Math.floor(i / columns);
        const col = i % columns;
        generated.push({
          id: `${line.id}-${String(i + 1).padStart(3, "0")}`,
          name: `${line.name}-${i + 1}`,
          type: line.type,
          lineId: line.id,
          buildingId: line.buildingId,
          stage: line.stage,
          position: [
            building.position[0] - building.size[0] * 0.38 + col * spacingX,
            0.36,
            building.position[2] - building.size[2] * 0.34 + row * spacingZ,
          ],
        });
      }
    });

    schema.assets = generated;
    buildInstancedAssets(generated);
  }

  function buildLodProductionLines() {
    groups.lod.clear();
    FactoryCoreSchema.lines.forEach((line) => {
      const building = FactoryCoreSchema.buildings.find((item) => item.id === line.buildingId);
      if (!building) return;

      const lod = new THREE.LOD();
      const shell = new THREE.Mesh(
        new THREE.BoxGeometry(building.size[0] * 0.72, 0.16, 0.5),
        new THREE.MeshBasicMaterial({ color: 0x5b7779, transparent: true, opacity: 0.48 }),
      );
      const mid = new THREE.Mesh(
        new THREE.BoxGeometry(building.size[0] * 0.74, 0.24, 0.7),
        new THREE.MeshStandardMaterial({ color: 0x87aeb0, roughness: 0.7, metalness: 0.06 }),
      );
      const high = createLineDetail(building.size[0] * 0.72, 0x63e3eb);

      lod.addLevel(high, 0);
      lod.addLevel(mid, 14);
      lod.addLevel(shell, 26);
      lod.position.set(building.position[0], 0.16, building.position[2] + building.size[2] * 0.15);
      lod.userData = { kind: "lod-line", stage: line.stage, lineId: line.id };
      groups.lod.add(lod);
    });
  }

  function createLineDetail(width, color) {
    const group = new THREE.Group();
    const railMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.72 });
    [-0.26, 0.26].forEach((z) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(width, 0.07, 0.055), railMat);
      rail.position.z = z;
      group.add(rail);
    });
    for (let i = 0; i < 12; i += 1) {
      const node = new THREE.Mesh(
        new THREE.BoxGeometry(0.25, 0.18, 0.56),
        new THREE.MeshBasicMaterial({ color: 0xf2c66d, transparent: true, opacity: 0.62 }),
      );
      node.position.x = -width / 2 + i * (width / 11);
      group.add(node);
    }
    return group;
  }

  function createOverlayLabel(asset) {
    const label = document.createElement("div");
    label.className = "asset-label";
    label.id = `overlay-node-${asset.id}`;
    label.innerHTML = `<strong>${asset.id}</strong><span>--</span>`;
    dom.overlayRoot.appendChild(label);
    state.labels.set(asset.id, { element: label, anchor: new THREE.Vector3(asset.position[0], asset.position[1] + 0.72, asset.position[2]), asset });
  }

  function getDeviceGeometry(type) {
    if (type === "FORMATION_CABINET") return new THREE.BoxGeometry(0.52, 0.72, 0.42);
    if (type === "ASSEMBLY_CELL") return new THREE.BoxGeometry(0.48, 0.56, 0.48);
    if (type === "TEST_STATION") return new THREE.BoxGeometry(0.62, 0.46, 0.5);
    return new THREE.BoxGeometry(0.5, 0.5, 0.5);
  }

  function getTypeColor(type) {
    return {
      FORMATION_CABINET: 0x9be7ff,
      GRADING_CABINET: 0xb1f6c7,
      AGING_RACK: 0xffe29a,
      ASSEMBLY_CELL: 0x7bdcff,
      TEST_STATION: 0xf2d27d,
      AIR_COMPRESSOR: 0x88b7ff,
      WINDER: 0xffc0a1,
      STACKER: 0xc9b6ff,
      AGV: 0xffef8a,
      ASRS_RACK: 0xa8f0d4,
      CHILLER: 0x83e3ff,
      RTO_UNIT: 0xff9f9f,
    }[type] || 0xdde8ea;
  }

  function getXrayMaterial() {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      uniforms: {
        baseColor: { value: new THREE.Color(0x63e3eb) },
        alpha: { value: 0.27 },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 baseColor;
        uniform float alpha;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float rim = 1.0 - max(dot(vNormal, vView), 0.0);
          vec3 color = baseColor * (0.55 + rim * 1.25);
          gl_FragColor = vec4(color, alpha + rim * 0.34);
        }
      `,
    });
  }

  function bindUi() {
    renderer.domElement.addEventListener("pointerdown", onPointerDown);

    document.querySelectorAll("[data-collapse-target]").forEach((button) => {
      button.addEventListener("click", () => {
        const panel = document.getElementById(button.dataset.collapseTarget);
        panel.classList.toggle("collapsed");
        button.textContent = panel.classList.contains("collapsed") ? "展开" : "收起";
      });
    });

    dom.drawerToggle.addEventListener("click", () => {
      dom.detailDrawer.classList.toggle("collapsed");
      dom.drawerToggle.textContent = dom.detailDrawer.classList.contains("collapsed") ? "展开参数" : "收起参数";
    });

    document.querySelectorAll("[data-level]").forEach((button) => {
      button.addEventListener("click", () => {
        document.querySelectorAll("[data-level]").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        focusHydrationLevel(button.dataset.level);
      });
    });

    document.querySelectorAll("[data-stage]").forEach((button) => {
      button.addEventListener("click", () => {
        const stage = button.dataset.stage;
        if (state.activeStages.has(stage)) {
          state.activeStages.delete(stage);
          button.classList.remove("active");
        } else {
          state.activeStages.add(stage);
          button.classList.add("active");
        }
        updateStageVisibility();
      });
    });

    document.querySelectorAll("[data-label-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        document.querySelectorAll("[data-label-mode]").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        state.labelMode = button.dataset.labelMode;
      });
    });

    dom.assetFile.addEventListener("change", importAssetFile);
    dom.cadFile.addEventListener("change", importCadFile);
    dom.modelFile.addEventListener("change", importModelFile);
    dom.loadDemo.addEventListener("click", startDemoTelemetry);
  }

  function focusHydrationLevel(level) {
    groups.env.visible = true;
    groups.buildings.visible = level !== "park" || true;
    groups.floors.visible = level === "floor" || level === "asset" || level === "telemetry";
    groups.assets.visible = level === "asset" || level === "telemetry";
    groups.lod.visible = level === "asset" || level === "telemetry";

    if (level === "building") {
      camera.position.set(13, 9, 15);
    } else if (level === "floor") {
      camera.position.set(9, 8, 12);
    } else if (level === "asset" || level === "telemetry") {
      camera.position.set(7, 5.5, 8.5);
    } else {
      camera.position.set(18, 15, 22);
    }
    controls.update();
  }

  function onPointerDown(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointer, camera);
    const orderedTargets = [
      ...state.pickTargets.filter((target) => target.userData.kind === "instanced-asset"),
      ...state.pickTargets.filter((target) => target.userData.kind !== "instanced-asset"),
    ];
    const hits = raycaster.intersectObjects(orderedTargets, true);
    const hit = hits.find((item) => item.object.userData.pickable || item.object.parent?.userData?.pickable);
    if (!hit) {
      dom.selectedCard.innerHTML = `<strong>未命中对象</strong><span>请切换到 L4 设备实例化，或靠近后点击设备块。</span>`;
      return;
    }

    const object = hit.object.userData.pickable ? hit.object : hit.object.parent;
    if (object.userData.kind === "instanced-asset") {
      const asset = object.userData.instances[hit.instanceId || 0];
      selectObject({
        kind: "device",
        id: asset.id,
        name: asset.name,
        detail: `${asset.type} / ${asset.lineId} / ${asset.stage}`,
      });
      state.selectedAssetId = asset.id;
      pulseInstance(object, hit.instanceId || 0);
      return;
    }

    if (object.userData.kind === "building") {
      toggleBuildingXray(object);
      hydrateBuilding(object.userData.assetId);
    }

    selectObject({
      kind: object.userData.kind,
      id: object.userData.assetId,
      name: object.userData.name,
      detail: `${object.userData.stage || "park"} / ${object.userData.kind}`,
    });
    state.selectedAssetId = object.userData.assetId;
  }

  function toggleBuildingXray(mesh) {
    groups.buildings.children.forEach((building) => {
      if (building.userData.originalMaterial) building.material = building.userData.originalMaterial;
    });
    mesh.material = getXrayMaterial();
  }

  function pulseInstance(mesh, instanceId) {
    if (!mesh.setColorAt) return;
    const color = new THREE.Color(0xf2c66d);
    mesh.setColorAt(instanceId, color);
    mesh.instanceColor.needsUpdate = true;
    window.setTimeout(() => {
      mesh.setColorAt(instanceId, new THREE.Color(getTypeColor(mesh.userData.assetType)));
      mesh.instanceColor.needsUpdate = true;
    }, 650);
  }

  function selectObject(selection) {
    state.selected = selection;
    dom.selectedCard.innerHTML = `
      <strong>${selection.name}</strong>
      <span>ID: ${selection.id}</span>
      <span>${selection.detail}</span>
    `;
    renderDetailDrawer(selection);
  }

  function renderDetailDrawer(selection) {
    const params = buildObjectParams(selection);
    dom.detailDrawer.classList.remove("collapsed");
    dom.drawerToggle.textContent = "收起参数";
    dom.detailKind.textContent = selection.kind || "object";
    dom.detailTitle.textContent = selection.name || selection.id || "未命名对象";
    dom.detailSubtitle.textContent = `ID: ${selection.id || "--"} / ${selection.detail || "--"}`;
    dom.paramGrid.innerHTML = params.map(([label, value]) => `
      <div class="param-item">
        <span>${label}</span>
        <strong>${value}</strong>
      </div>
    `).join("");
  }

  function buildObjectParams(selection) {
    const type = selection.detail?.split(" / ")[0] || selection.kind || "GENERIC";
    return [
      ["名称", selection.name || "--"],
      ["厂家", "待客户提供"],
      ["型号", type],
      ["生产日期", "2026-01"],
      ["质保期", "第1年 / 5年"],
      ["尺寸", "按CAD/BIM映射"],
      ["重量", "待录入"],
      ["装机功率", estimatePower(type)],
      ["电压等级", "380V / 10kV"],
      ["实时电流", randomMetric(80, 420, "A")],
      ["实时电压", randomMetric(360, 410, "V")],
      ["频率", "50.0 Hz"],
      ["功率", randomMetric(15, 260, "kW")],
      ["转速", randomMetric(800, 3200, "rpm")],
      ["流量", randomMetric(12, 180, "m3/h")],
      ["温度", randomMetric(24, 68, "C")],
      ["压力", randomMetric(0.4, 1.2, "MPa")],
      ["振动", randomMetric(0.8, 4.5, "mm/s")],
      ["含化学品", type.includes("INJECT") || type.includes("SLURRY") ? "是" : "否"],
    ];
  }

  function estimatePower(type) {
    if (type.includes("FORMATION") || type.includes("GRADING")) return "120 kW";
    if (type.includes("COATER") || type.includes("OVEN")) return "280 kW";
    if (type.includes("CHILLER")) return "450 kW";
    if (type.includes("AIR_COMPRESSOR")) return "160 kW";
    return "45 kW";
  }

  function randomMetric(min, max, unit) {
    return `${(min + Math.random() * (max - min)).toFixed(max < 10 ? 2 : 1)} ${unit}`;
  }

  function updateStageVisibility() {
    [groups.buildings, groups.floors, groups.lod].forEach((group) => {
      group.children.forEach((object) => {
        const stage = object.userData.stage;
        object.visible = !stage || state.activeStages.has(stage);
      });
    });

    state.instancedBatches.forEach((mesh) => {
      const visibleCount = mesh.userData.instances.filter((asset) => state.activeStages.has(asset.stage)).length;
      mesh.visible = visibleCount > 0;
    });

    state.labels.forEach(({ element, asset }) => {
      element.style.display = state.activeStages.has(asset.stage) ? "block" : "none";
    });
  }

  function importCadFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    dom.cadPlate.textContent = `CAD loaded: ${file.name}`;
  }

  function importModelFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const ext = file.name.split(".").pop()?.toUpperCase() || "MODEL";
    dom.modelStatus.textContent = `${ext} 已接收，等待轻量化转换与对象匹配`;
    selectObject({
      kind: "model-replacement",
      id: file.name,
      name: "模型迭代文件",
      detail: "BIM/SolidWorks -> lightweight block -> asset_code/model_ref replacement",
    });
  }

  function importAssetFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!/\.csv$|\.txt$/i.test(file.name)) {
      dom.cadPlate.textContent = file.name + " 已接入上传入口；XLSX 将交给后端解析为资产树";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const assets = parseAssetCsv(String(reader.result || ""));
      if (!assets.length) {
        dom.cadPlate.textContent = "资产树为空或字段无法识别";
        return;
      }
      applyImportedAssets(assets);
      dom.cadPlate.textContent = `Asset tree loaded: ${assets.length} objects`;
    };
    reader.readAsText(file, "utf-8");
  }

  function parseAssetCsv(text) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = splitCsvLine(lines[0]).map((header) => header.trim());
    return lines.slice(1).map((line) => {
      const cells = splitCsvLine(line);
      const row = {};
      headers.forEach((key, index) => { row[key] = cells[index] || ""; });
      const id = row.asset_code || row.assetCode || row.id || row.code;
      return {
        id,
        name: row.name || row.asset_name || row.assetName || id || "Unnamed",
        type: row.asset_type || row.assetType || row.type || "GENERIC_DEVICE",
        level: normalizeAssetLevel(row.level_code || row.level || row.default_level || row.layer || ""),
        parentId: row.parent_code || row.parentCode || row.parentId || "",
        siteId: row.site_code || row.siteCode || "",
        location: row.location || row.position || "",
        modelRef: row.model_ref || row.modelRef || "",
        raw: row,
      };
    }).filter((item) => item.id);
  }

  function splitCsvLine(line) {
    const cells = [];
    let current = "";
    let quoted = false;
    for (const char of line) {
      if (char === "\"") quoted = !quoted;
      else if (char === "," && !quoted) {
        cells.push(current.trim());
        current = "";
      } else current += char;
    }
    cells.push(current.trim());
    return cells;
  }

  function applyImportedAssets(assets) {
    const imported = deriveLayoutFromAssetTree(assets);
    FactoryCoreSchema.sites = imported.sites;
    FactoryCoreSchema.buildings = imported.buildings;
    FactoryCoreSchema.lines = imported.lines;
    FactoryCoreSchema.assets = imported.devices;

    state.labels.forEach(({ element }) => element.remove());
    state.labels.clear();
    state.hydratedBuildings.clear();
    state.selectedAssetId = null;
    groups.floors.clear();
    state.pickTargets = state.pickTargets.filter((target) => !["floor", "building", "instanced-asset"].includes(target.userData.kind));

    buildBuildings();
    buildLodProductionLines();
    buildInstancedAssets(FactoryCoreSchema.assets);
    updateCounters();
    updateStageVisibility();
    focusHydrationLevel("asset");
    document.querySelectorAll("[data-level]").forEach((item) => item.classList.toggle("active", item.dataset.level === "asset"));
  }

  function deriveLayoutFromAssetTree(assets) {
    const normalized = assets.map((asset) => ({ ...asset, level: normalizeAssetLevel(asset.level) }));
    const sites = normalized.filter((asset) => asset.level === "SITE");
    const buildingsRaw = normalized.filter((asset) => asset.level === "BUILDING");
    const linesRaw = normalized.filter((asset) => asset.level === "LINE");
    const devicesRaw = normalized.filter((asset) => asset.level === "DEVICE" || asset.level === "COMPONENT");

    const fallbackSite = sites[0] || { id: "IMPORTED-SITE", name: "导入园区" };
    const fallbackBuildings = buildingsRaw.length ? buildingsRaw : [{ id: "IMPORTED-BUILDING", name: "导入厂房", level: "BUILDING" }];
    const columns = Math.ceil(Math.sqrt(fallbackBuildings.length));

    const buildings = fallbackBuildings.map((asset, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const relatedLines = linesRaw.filter((line) => line.parentId === asset.id || isDescendantOf(line, asset.id, normalized));
      const relatedDevices = devicesRaw.filter((device) => isDescendantOf(device, asset.id, normalized));
      const width = THREE.MathUtils.clamp(6 + Math.sqrt(Math.max(relatedDevices.length, 4)) * 0.72, 6, 13);
      const depth = THREE.MathUtils.clamp(5 + Math.max(relatedLines.length, 1) * 1.35, 5, 10.5);

      return {
        id: asset.id,
        name: asset.name,
        stage: pickStage(index),
        position: [(col - (columns - 1) / 2) * 11, 0, row * 9 - 2],
        size: [width, 3.2 + Math.min(relatedLines.length, 3) * 0.35, depth],
        floors: Math.max(1, Math.min(4, Number(asset.raw?.floors || asset.raw?.floor_count || relatedLines.length || 2))),
        source: "asset-tree",
      };
    });

    const buildingById = new Map(buildings.map((building) => [building.id, building]));
    const lines = linesRaw.map((line, index) => {
      const buildingId = findAncestorByLevel(line, normalized, "BUILDING")?.id || buildings[index % buildings.length].id;
      const lineDevices = devicesRaw.filter((device) => device.parentId === line.id || isDescendantOf(device, line.id, normalized));
      return {
        id: line.id,
        buildingId,
        name: line.name,
        stage: buildingById.get(buildingId)?.stage || pickStage(index),
        count: Math.max(lineDevices.length, 1),
        type: lineDevices[0]?.type || "GENERIC_DEVICE",
        source: "asset-tree",
      };
    });

    if (!lines.length) {
      buildings.forEach((building) => {
        const lineDevices = devicesRaw.filter((device) => findAncestorByLevel(device, normalized, "BUILDING")?.id === building.id);
        lines.push({
          id: building.id + "-LINE-01",
          buildingId: building.id,
          name: building.name + "默认产线",
          stage: building.stage,
          count: Math.max(lineDevices.length, 1),
          type: lineDevices[0]?.type || "GENERIC_DEVICE",
          source: "auto-line",
        });
      });
    }

    const lineById = new Map(lines.map((line) => [line.id, line]));
    const devicesByLine = new Map(lines.map((line) => [line.id, []]));
    devicesRaw.forEach((device, index) => {
      const lineAncestor = findAncestorByLevel(device, normalized, "LINE");
      const buildingAncestor = findAncestorByLevel(device, normalized, "BUILDING");
      let lineId = lineAncestor?.id;
      if (!lineId || !lineById.has(lineId)) {
        const buildingId = buildingAncestor?.id || buildings[index % buildings.length].id;
        lineId = lines.find((line) => line.buildingId === buildingId)?.id || lines[index % lines.length].id;
      }
      devicesByLine.get(lineId)?.push(device);
    });

    const devices = [];
    devicesByLine.forEach((lineDevices, lineId) => {
      const line = lineById.get(lineId);
      const building = buildingById.get(line.buildingId);
      const count = Math.max(lineDevices.length, 1);
      const columnsForLine = Math.ceil(Math.sqrt(count));
      const rowsForLine = Math.ceil(count / columnsForLine);
      const spacingX = building.size[0] * 0.78 / Math.max(columnsForLine, 1);
      const spacingZ = building.size[2] * 0.68 / Math.max(rowsForLine, 1);

      lineDevices.forEach((device, index) => {
        const col = index % columnsForLine;
        const row = Math.floor(index / columnsForLine);
        devices.push({
          ...device,
          lineId,
          buildingId: building.id,
          stage: building.stage,
          position: [
            building.position[0] - building.size[0] * 0.34 + col * spacingX,
            0.36,
            building.position[2] - building.size[2] * 0.28 + row * spacingZ,
          ],
        });
      });
    });

    return {
      sites: [{ id: fallbackSite.id, name: fallbackSite.name, position: [0, 0, 0] }],
      buildings,
      lines,
      devices,
    };
  }

  function normalizeAssetLevel(level) {
    const value = String(level || "").trim().toUpperCase();
    if (["SITE", "PARK", "BASE", "CAMPUS", "园区", "基地"].includes(value)) return "SITE";
    if (["BUILDING", "WORKSHOP", "FACTORY", "PLANT", "AREA", "ZONE", "单体", "厂房", "车间", "区域"].includes(value)) return "BUILDING";
    if (["LINE", "PRODUCTION_LINE", "PROCESS_LINE", "产线", "生产线", "工艺线"].includes(value)) return "LINE";
    if (["COMPONENT", "PART", "部件", "组件"].includes(value)) return "COMPONENT";
    return "DEVICE";
  }

  function findAncestorByLevel(asset, allAssets, level) {
    const byId = new Map(allAssets.map((item) => [item.id, item]));
    let cursor = byId.get(asset.parentId);
    while (cursor) {
      if (cursor.level === level) return cursor;
      cursor = byId.get(cursor.parentId);
    }
    return null;
  }

  function isDescendantOf(asset, ancestorId, allAssets) {
    const byId = new Map(allAssets.map((item) => [item.id, item]));
    let cursor = byId.get(asset.parentId);
    while (cursor) {
      if (cursor.id === ancestorId) return true;
      cursor = byId.get(cursor.parentId);
    }
    return false;
  }

  function pickStage(index) {
    return ["front", "middle", "back"][index % 3];
  }

  function buildInstancedAssets(assets) {
    groups.assets.clear();
    state.instancedBatches.length = 0;
    state.pickTargets = state.pickTargets.filter((target) => target.userData.kind !== "instanced-asset");

    const batches = groupBy(assets, (asset) => asset.type || "GENERIC_DEVICE");
    Object.entries(batches).forEach(([type, batchAssets]) => {
      const geometry = getDeviceGeometry(type);
      const material = new THREE.MeshStandardMaterial({
        color: getTypeColor(type),
        roughness: 0.72,
        metalness: 0.12,
      });
      const mesh = new THREE.InstancedMesh(geometry, material, batchAssets.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.userData = {
        pickable: true,
        kind: "instanced-asset",
        assetType: type,
        instances: batchAssets,
      };

      batchAssets.forEach((asset, index) => {
        tmpMatrix.compose(
          new THREE.Vector3(asset.position[0], asset.position[1], asset.position[2]),
          new THREE.Quaternion(),
          new THREE.Vector3(1, 1, 1),
        );
        mesh.setMatrixAt(index, tmpMatrix);
        if (mesh.setColorAt) mesh.setColorAt(index, new THREE.Color(getTypeColor(type)));
        createOverlayLabel(asset);
      });

      groups.assets.add(mesh);
      state.instancedBatches.push(mesh);
      state.pickTargets.push(mesh);
    });
  }

  function connectMqtt() {
    if (!window.mqtt) return;
    const hostname = location.hostname || "localhost";
    const mqttUrl = `ws://${hostname}:8083/mqtt`;
    const client = mqtt.connect(mqttUrl, { connectTimeout: 1500, reconnectPeriod: 5000 });

    client.on("connect", () => {
      dom.mqttStatus.textContent = "ONLINE";
      dom.mqttStatus.className = "good";
      client.subscribe("factory/+/+/telemetry");
    });
    client.on("offline", () => {
      dom.mqttStatus.textContent = "DEMO";
      dom.mqttStatus.className = "";
    });
    client.on("error", () => {
      dom.mqttStatus.textContent = "WAITING";
      dom.mqttStatus.className = "";
    });
    client.on("message", (_topic, message) => {
      try {
        const payload = JSON.parse(message.toString());
        updateTelemetry(payload.deviceId || payload.assetCode, payload);
      } catch (error) {
        console.warn("MQTT payload ignored", error);
      }
    });
  }

  function startDemoTelemetry() {
    if (state.demoTimer) {
      clearInterval(state.demoTimer);
      state.demoTimer = null;
      dom.loadDemo.textContent = "载入通用园区样例";
      return;
    }

    dom.loadDemo.textContent = "停止样例数据";
    state.demoTimer = setInterval(() => {
      const sample = FactoryCoreSchema.assets[Math.floor(Math.random() * FactoryCoreSchema.assets.length)];
      if (!sample) return;
      const value = 40 + Math.random() * 55;
      updateTelemetry(sample.id, {
        deviceId: sample.id,
        metrics: { load: value },
        realtimeValue: value.toFixed(1),
        unit: "%",
      });
    }, 450);
  }

  function updateTelemetry(deviceId, payload) {
    if (!deviceId) return;
    const value = payload.realtimeValue ?? payload.metrics?.load ?? payload.metrics?.pressure ?? payload.pressure ?? "--";
    const unit = payload.unit || (payload.metrics?.pressure !== undefined || payload.pressure !== undefined ? "bar" : "%");
    const numeric = Number(value);
    state.telemetry.set(deviceId, { value, unit, at: Date.now() });

    const label = state.labels.get(deviceId);
    if (!label) return;
    label.element.innerHTML = `<strong>${deviceId}</strong><span>${Number.isFinite(numeric) ? numeric.toFixed(1) : value} ${unit}</span>`;
    label.element.classList.toggle("warn", Number.isFinite(numeric) && numeric > 82);
  }

  function updateOverlayLabels() {
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);

    const visibleCandidates = [];
    state.labels.forEach((entry) => {
      const { anchor, asset } = entry;
      if (!state.activeStages.has(asset.stage) || !frustum.containsPoint(anchor)) {
        entry.element.style.display = "none";
        return;
      }
      const distance = camera.position.distanceTo(anchor);
      const selected = asset.id === state.selectedAssetId;
      const stride = state.labelMode === "all" ? 1 : state.labelMode === "balanced" ? 6 : 16;
      const indexHint = Number(asset.id.match(/(\d+)$/)?.[1] || 0);
      if (!selected && indexHint % stride !== 0 && distance > 10) {
        entry.element.style.display = "none";
        return;
      }
      visibleCandidates.push({ ...entry, distance, selected });
    });

    const maxLabels = state.labelMode === "all" ? 80 : state.labelMode === "balanced" ? 34 : 18;
    visibleCandidates
      .sort((a, b) => Number(b.selected) - Number(a.selected) || a.distance - b.distance)
      .forEach((entry, index) => {
        const { element, anchor, distance, selected } = entry;
        if (index >= maxLabels && !selected) {
          element.style.display = "none";
          return;
        }
        if (distance > 38 && !selected) {
          element.style.display = "none";
          return;
        }

        element.style.display = "block";
        element.classList.toggle("selected", selected);
        tmpVector.copy(anchor).project(camera);
        const x = (tmpVector.x * 0.5 + 0.5) * window.innerWidth;
        const y = (-tmpVector.y * 0.5 + 0.5) * window.innerHeight;
        element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
        element.style.opacity = selected ? "1" : String(THREE.MathUtils.clamp(1.15 - distance / 34, 0.24, 0.88));
      });

    state.labels.forEach(({ element }) => {
      if (!visibleCandidates.some((entry) => entry.element === element)) {
        element.style.display = "none";
      }
    });
  }

  function animate(now) {
    requestAnimationFrame(animate);
    controls.update();
    groups.env.rotation.y += 0.00035;

    tmpVectorB.copy(camera.position);
    state.instancedBatches.forEach((mesh) => {
      mesh.frustumCulled = true;
    });

    renderer.render(scene, camera);
    updateStats(now || performance.now());
  }

  function updateStats(now) {
    state.frameCounter += 1;
    if (now - state.fpsTimer > 500) {
      const fps = Math.round((state.frameCounter * 1000) / (now - state.fpsTimer));
      dom.fps.textContent = String(fps);
      dom.drawCalls.textContent = String(renderer.info.render.calls);
      state.frameCounter = 0;
      state.fpsTimer = now;
    }
  }

  function updateCounters() {
    dom.countBuilding.textContent = String(FactoryCoreSchema.buildings.length);
    dom.countLine.textContent = String(FactoryCoreSchema.lines.length);
    dom.countDevice.textContent = String(FactoryCoreSchema.assets.length);
  }

  function groupBy(items, getKey) {
    return items.reduce((acc, item) => {
      const key = getKey(item);
      acc[key] ||= [];
      acc[key].push(item);
      return acc;
    }, {});
  }

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
})();
