// Newton's law of gravity: twice as far from the star, a quarter of the pull.

/** How strongly the star pulls. Try other numbers. */
export const PULL = 6e6;

/** What the star does to a planet at x, y: the change of its speed in each second. */
function pull(x, y) {
  const far = Math.hypot(x, y);
  const a = -PULL / far ** 3;
  return [a * x, a * y];
}

/** Moves a planet on by dt seconds. The star is at 0, 0. */
export function step(planet, dt) {
  const [ax, ay] = pull(planet.x, planet.y);
  planet.x += planet.vx * dt + (ax * dt * dt) / 2;
  planet.y += planet.vy * dt + (ay * dt * dt) / 2;
  // The mean of the pull before and after: this keeps the orbits closed.
  const [bx, by] = pull(planet.x, planet.y);
  planet.vx += ((ax + bx) / 2) * dt;
  planet.vy += ((ay + by) / 2) * dt;
}

/** The time of one round in seconds, from Kepler's third law; none if the planet never returns. */
export function period(planet) {
  const energy = (planet.vx ** 2 + planet.vy ** 2) / 2 - PULL / Math.hypot(planet.x, planet.y);
  if (energy >= 0) return null;
  const half = -PULL / (2 * energy);
  return 2 * Math.PI * Math.sqrt(half ** 3 / PULL);
}
