const viewer = new Cesium.Viewer('cesiumContainer', {
    terrainProvider: new Cesium.EllipsoidTerrainProvider(),
    baseLayerPicker: true,
    animation: true,
    timeline: true
});

const start = Cesium.JulianDate.now();
const stop = Cesium.JulianDate.addSeconds(start, 5400, new Cesium.JulianDate());

viewer.clock.startTime = start.clone();
viewer.clock.stopTime = stop.clone();
viewer.clock.currentTime = start.clone();
viewer.clock.clockRange = Cesium.ClockRange.LOOP_STOP;
viewer.clock.multiplier = 10;
viewer.clock.shouldAnimate = true;

viewer.timeline.zoomTo(start, stop);

function generateOrbit() {
    const property = new Cesium.SampledPositionProperty();

    const radius = 7000000;
    const period = 5400;

    for (let i = 0; i <= 360; i++) {
        const angle = Cesium.Math.toRadians(i);
        const time = Cesium.JulianDate.addSeconds(start, i * (period / 360), new Cesium.JulianDate());

        const x = radius * Math.cos(angle);
        const y = radius * Math.sin(angle);
        const z = 0;

        property.addSample(time, new Cesium.Cartesian3(x, y, z));
    }

    return property;
}

let satellite;
let orbitProperty;

function runSimulation() {

    viewer.entities.removeAll();

    orbitProperty = generateOrbit();

    satellite = viewer.entities.add({
        availability: new Cesium.TimeIntervalCollection([
            new Cesium.TimeInterval({
                start: start,
                stop: stop
            })
        ]),
        position: orbitProperty,
        orientation: new Cesium.VelocityOrientationProperty(orbitProperty),
        point: {
            pixelSize: 10,
            color: Cesium.Color.YELLOW
        },
        path: {
            resolution: 1,
            material: Cesium.Color.RED,
            width: 2
        }
    });

    updateFollowMode();
}

function updateFollowMode() {
    const follow = document.getElementById("followToggle").checked;

    if (follow && satellite) {
        viewer.trackedEntity = satellite;
    } else {
        viewer.trackedEntity = undefined;
    }
}

document.getElementById("followToggle").addEventListener("change", updateFollowMode);