// Bootstrap: read the optional screenshot-scene query (?shot=title|play|
// rings|end) used to take the entry's screenshots deterministically, then
// start the game loop. The world seed is fixed inside the game, so a
// screenshot scene is the same valley players fly. Normal visits get no
// query and the live game.

import { Game } from './game.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('game');
const game = new Game(canvas, { shot: params.get('shot') });
// A handle for automated playtests and curious players in the console.
window.auroraRidge = game;
game.run();
