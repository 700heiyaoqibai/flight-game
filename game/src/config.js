// Aurora Ridge Air Rally — shared constants.
// One place for the numbers every other module reads: the course, the
// physics limits and the palette. Nothing here reaches outside game/.

// The course runs north: start runway near z = 0, destination runway near
// z = -COURSE.endZ. All distances are metres, speeds metres/second.
export const COURSE = {
  startZ: 260,          // where the plane sits on the start runway
  endZ: 9200,           // destination runway centre distance (flying -z)
  ringCount: 8,
  timeLimit: 210,       // seconds to finish the rally
  ringRadius: 26,       // metres; fly through the hoop
  ringScore: 100,
  ringCenterBonus: 50,  // extra for crossing within the inner third
  landScore: 300,
};

// Flight model limits (arcade, forgiving on purpose).
export const PLANE = {
  minSpeed: 0,
  maxSpeed: 78,
  cruiseSpeed: 46,
  stallSpeed: 24,
  takeoffSpeed: 30,
  maxThrottle: 1,
  accel: 9,             // m/s^2 at full throttle on the ground
  drag: 0.0035,
  maxPitch: 0.42,       // radians, about 24 degrees
  maxRoll: 1.05,        // radians, about 60 degrees
  pitchRate: 1.5,       // rad/s of pitch change at full stick
  rollRate: 2.6,        // rad/s of roll change at full stick
  gravitySink: 9.2,     // m/s^2 pulling the nose path down when slow
};

// World shape: the valley centreline wanders with two sine waves; ridges
// rise on both sides. world.js turns these into a heightfield.
export const WORLD = {
  cell: 50,                    // heightfield cell size, metres
  cols: 130,                   // x from -3250 to +3250
  rows: 210,                   // z from +750 to -9750
  originX: -3250,
  originZ: 750,
  viewDistance: 2600,          // how far ahead the renderer draws
  valleyHalf: 340,             // flat-ish valley floor half width
  ridgeHeight: 620,            // how high the side ridges climb
  riverHalf: 42,               // river half width along the centreline
  snowLine: 430,               // altitude where rock turns to snow
};

// Golden-hour palette: warm low sun, teal shadows, lit instruments.
export const COLORS = {
  skyTop: '#2e5f8a',
  skyMid: '#7fb2d9',
  skyLow: '#f6c98a',
  sunGlow: '#ffe9b8',
  fog: '#cfdde8',
  grassA: '#5d8f4e',
  grassB: '#79a856',
  meadow: '#a9b45e',
  forest: '#2f5d3a',
  rock: '#8a8378',
  snow: '#f4f7f5',
  water: '#3d7ea6',
  sand: '#cbb98a',
  runway: '#4a4a4f',
  runwayMark: '#f2f2ee',
  planeBody: '#c8402a',
  planeTrim: '#f3e5c8',
  ring: '#ffb52e',
  ringDone: '#57d977',
  ringMissed: '#8d99a6',
  panel: '#20242c',
  panelEdge: '#39404d',
  gaugeFace: '#10151d',
  gaugeInk: '#e8f1f8',
  gaugeAccent: '#ffb52e',
  gaugeDanger: '#e5484d',
};
