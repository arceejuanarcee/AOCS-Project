const { ipcRenderer } = require('electron');
const satelliteJs = require('satellite.js');

let viewer;
const satellites = [];
let axesEntities = [];

const satelliteSelect = document.getElementById('satelliteSelect');
const followToggle = document.getElementById('followToggle');
const axesToggle = document.getElementById('axesToggle');
const addDemoBtn = document.getElementById('addDemoBtn');
const clearBtn = document.getElementById('clearBtn');
const fetchBtn = document.getElementById('fetchBtn');
const noradInput = document.getElementById('noradInput');
const epochInput = document.getElementById('epochInput');

let followActive = false;

const SIM_DURATION = 86400;
const STEP = 60;

// Chase-cam offset: behind and above the satellite (in satellite body frame)
const FOLLOW_OFFSET = new Cesium.Cartesian3(-2000000, 0, 800000);

function getSelectedSatellite() {
    return satellites[Number(satelliteSelect.value)];
}

function refreshSelect() {
    satelliteSelect.innerHTML = '';
    satellites.forEach((s, i) => {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = s.name;
        satelliteSelect.appendChild(opt);
    });
}

async function buildViewer() {
    viewer = new Cesium.Viewer('cesiumContainer', {
        terrainProvider: new Cesium.EllipsoidTerrainProvider(),
        baseLayerPicker: false,
        animation: true,
        timeline: true
    });

    viewer.imageryLayers.removeAll();

    const provider = await Cesium.ArcGisMapServerImageryProvider.fromUrl(
        'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'
    );

    viewer.imageryLayers.addImageryProvider(provider);

    viewer.clock.shouldAnimate = true;

    viewer.scene.postUpdate.addEventListener(() => {
        if (!followActive) return;

        const sat = getSelectedSatellite();
        if (!sat) return;

        const time = viewer.clock.currentTime;
        const pos = sat.entity.position.getValue(time);
        if (!pos) return;

        // Validate position is a real non-zero vector before moving camera
        const lenSq = Cesium.Cartesian3.magnitudeSquared(pos);
        if (!isFinite(lenSq) || lenSq < 1) return;

        const ori = sat.entity.orientation.getValue(time);

        if (ori) {
            // Use the satellite's orientation to rotate the offset into world space,
            // giving a true chase-cam that stays behind the satellite as it orbits.
            const rotMatrix = Cesium.Matrix3.fromQuaternion(ori, new Cesium.Matrix3());
            const worldOffset = Cesium.Matrix3.multiplyByVector(
                rotMatrix,
                FOLLOW_OFFSET,
                new Cesium.Cartesian3()
            );
            const camPos = Cesium.Cartesian3.add(pos, worldOffset, new Cesium.Cartesian3());

            viewer.camera.setView({
                destination: camPos,
                orientation: {
                    // Point toward the satellite from the camera position
                    direction: Cesium.Cartesian3.normalize(
                        Cesium.Cartesian3.subtract(pos, camPos, new Cesium.Cartesian3()),
                        new Cesium.Cartesian3()
                    ),
                    // Use the satellite's "up" axis (column 2 of rotation matrix) as camera up
                    up: Cesium.Matrix3.getColumn(rotMatrix, 2, new Cesium.Cartesian3())
                }
            });
        } else {
            // Fallback: simple nadir-pointing offset if orientation isn't available yet
            viewer.camera.lookAt(
                pos,
                new Cesium.Cartesian3(-2000000, -2000000, 800000)
            );
        }
    });
}

function buildOrbit(satrec) {
    const sampled = new Cesium.SampledPositionProperty();

    // Align orbit samples to the viewer clock's startTime so samples
    // map correctly to the timeline — mismatch here caused the
    // "longitude of undefined" crash when Cesium tried to project a
    // zero/NaN position returned for out-of-range time queries.
    const startJd = viewer.clock.startTime;
    const startDate = Cesium.JulianDate.toDate(startJd);

    for (let t = 0; t <= SIM_DURATION; t += STEP) {
        const date = new Date(startDate.getTime() + t * 1000);

        const pv = satelliteJs.propagate(satrec, date);
        if (!pv || !pv.position || typeof pv.position !== 'object') continue;

        const gmst = satelliteJs.gstime(date);
        const ecf = satelliteJs.eciToEcf(pv.position, gmst);

        const x = ecf.x * 1000;
        const y = ecf.y * 1000;
        const z = ecf.z * 1000;

        if (!isFinite(x) || !isFinite(y) || !isFinite(z)) continue;
        // Guard against satellite.js returning a zero vector on bad TLEs
        if (x === 0 && y === 0 && z === 0) continue;

        const time = Cesium.JulianDate.addSeconds(
            startJd,
            t,
            new Cesium.JulianDate()
        );

        sampled.addSample(time, new Cesium.Cartesian3(x, y, z));
    }

    // Tell Cesium not to extrapolate beyond the sampled window, which
    // would produce (0,0,0) and trigger the longitude crash.
    sampled.forwardExtrapolationType = Cesium.ExtrapolationType.HOLD;
    sampled.backwardExtrapolationType = Cesium.ExtrapolationType.HOLD;

    return sampled;
}

function createSatellite(satrec, name, color) {
    const position = buildOrbit(satrec);

    const entity = viewer.entities.add({
        position,
        orientation: new Cesium.VelocityOrientationProperty(position),

        box: {
            dimensions: new Cesium.Cartesian3(120000, 80000, 60000),
            material: color
        },

        path: {
            resolution: 60,
            width: 3,
            material: Cesium.Color.LIME,
            trailTime: 1800,
            // Only show the path within the sampled window to avoid
            // Cesium querying positions that resolve to zero/undefined.
            leadTime: 0
        }
    });

    return entity;
}

function updateAxes() {
    axesEntities.forEach(e => viewer.entities.remove(e));
    axesEntities = [];

    if (!axesToggle.checked) return;

    const sat = getSelectedSatellite();
    if (!sat) return;

    function axis(i, color) {
        return viewer.entities.add({
            polyline: {
                positions: new Cesium.CallbackProperty((time) => {
                    const pos = sat.entity.position.getValue(time);
                    const ori = sat.entity.orientation.getValue(time);

                    // Guard: reject zero-vector or invalid positions so the
                    // polyline renderer never receives an unprojectable point.
                    if (!pos || !ori) return [];
                    const lenSq = Cesium.Cartesian3.magnitudeSquared(pos);
                    if (!isFinite(lenSq) || lenSq < 1) return [];

                    const rot = Cesium.Matrix3.fromQuaternion(ori);
                    const dir = Cesium.Matrix3.getColumn(rot, i, new Cesium.Cartesian3());

                    const end = Cesium.Cartesian3.add(
                        pos,
                        Cesium.Cartesian3.multiplyByScalar(dir, 200000, new Cesium.Cartesian3()),
                        new Cesium.Cartesian3()
                    );

                    return [pos, end];
                }, false),
                width: 3,
                material: color
            }
        });
    }

    axesEntities.push(axis(0, Cesium.Color.RED));
    axesEntities.push(axis(1, Cesium.Color.GREEN));
    axesEntities.push(axis(2, Cesium.Color.BLUE));
}

function updateFollow() {
    followActive = followToggle.checked;

    if (!followActive) {
        // Release the camera lock so the user can freely navigate again
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    }
}

function addSatellite(name, satrec, color) {
    const entity = createSatellite(satrec, name, color);

    satellites.push({ name, entity });

    refreshSelect();

    viewer.zoomTo(entity);

    updateAxes();
}

function clearAll() {
    followActive = false;
    followToggle.checked = false;
    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    viewer.entities.removeAll();
    satellites.length = 0;
    satelliteSelect.innerHTML = '';
    axesEntities = [];
}

function addDemo() {
    const satrec = satelliteJs.twoline2satrec(
        "1 25544U 98067A   24084.54791667  .00002182  00000-0  40768-4 0  9990",
        "2 25544  51.6400  21.2500 0003650  78.1200  45.9000 15.50000000452331"
    );

    addSatellite("ISS Demo", satrec, Cesium.Color.YELLOW);
}

async function fetchSatellite() {
    const res = await ipcRenderer.invoke('fetch-ephemeris', {
        noradId: noradInput.value,
        epoch: epochInput.value
    });

    if (res.error) return;

    const satrec = satelliteJs.json2satrec(res.omm);
    addSatellite(res.name, satrec, Cesium.Color.CYAN);
}

satelliteSelect.addEventListener('change', updateAxes);
followToggle.addEventListener('change', updateFollow);
axesToggle.addEventListener('change', updateAxes);

addDemoBtn.addEventListener('click', addDemo);
clearBtn.addEventListener('click', clearAll);
fetchBtn.addEventListener('click', fetchSatellite);

buildViewer();