import { DEFAULT_SETTINGS } from '../src/core/settings';
import { slopePattern } from '../src/core/precedence';
const p = slopePattern(DEFAULT_SETTINGS, 25);
console.log(p.length, JSON.stringify(p.slice(0,40)));
