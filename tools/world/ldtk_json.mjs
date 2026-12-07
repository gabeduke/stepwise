// A JSON printer that writes files the way LDtk 1.5.3 saves them, so a
// file we edit and save looks exactly like one the editor saved.
//
// It is a port of deepnight's dn.data.JsonPretty ("Compact" level), which
// LDtk uses. Its rules, in short:
//   - Tabs for indentation, ": " after keys, no newline at the end of file.
//   - An object or array goes on one line when its *estimated* length is
//     85 or less (see estimate() below; the estimate is rough on purpose,
//     because LDtk's is, and the layout depends on it).
//   - On one line, objects look like `{ "a": 1, "b": 2 }`. Arrays of
//     numbers have no spaces `[20,13]`; arrays of up to 5 booleans and
//     arrays of 2+ other values get spaces `[ false ]`, `[ "a", "b" ]`;
//     a single non-number value gets none `["C"]`.
//   - Arrays of more than 85 numbers become a grid, 35 numbers per line.
//   - The "__header__" object, and the root object holding it, are always
//     on several lines.
//   - Whole numbers between -2^31 and 2^31 are ints; anything else is a
//     float, printed as JavaScript prints it (0.5, 0.08).
//   - An empty object with a key is written `"key" : {}` (a space before
//     the colon; that is how LDtk writes it).

const MAX = 85;

// Haxe on JavaScript calls a number an Int when it is whole and fits 32 bits.
const isInt = (v) => typeof v === 'number' && Math.ceil(v) === v % 2147483648;
const isNum = (v) => typeof v === 'number';

// LDtk's rough guess at how long a value would be on one line.
function estimate(v, depth = 0) {
  if (v === null) return 4;
  if (typeof v === 'number') return isInt(v) ? 4 : 5;
  if (typeof v === 'boolean') return v ? 4 : 5;
  if (typeof v === 'string') return v.length + 2;
  if (Array.isArray(v)) {
    if (v.length === 0) return 2;
    if (v.length < 50 && isNum(v[0])) return v.length;
    if (v.length > 5 || depth > 0) return 99;
    return v.reduce((n, e) => n + estimate(e, depth + 1), 0);
  }
  const keys = Object.keys(v);
  if (depth <= 0 && keys.length <= 5) return keys.reduce((n, k) => n + estimate(v[k], depth + 1), 0);
  return keys.length * 10;
}

export function stringify(json) {
  let out = '';
  let indent = 0;
  const tabs = () => '\t'.repeat(indent);
  const label = (name) => (name === null ? '' : `${JSON.stringify(name)}: `);

  function value(name, v, forceMulti = false) {
    if (name === '__header__') forceMulti = true;
    if (v === null || typeof v === 'boolean') out += label(name) + String(v);
    else if (typeof v === 'number') out += label(name) + String(v);
    // LDtk's files hold already-escaped strings; JSON.stringify gives the same text.
    else if (typeof v === 'string') out += label(name) + JSON.stringify(v);
    else if (Array.isArray(v)) array(name, v, forceMulti);
    else object(name, v, forceMulti);
  }

  function object(name, o, forceMulti) {
    const keys = Object.keys(o);
    if (keys.length === 0) { out += name === null ? '{}' : `${JSON.stringify(name)} : {}`; return; }
    out += label(name);
    if (estimate(o) <= MAX && !forceMulti) {
      out += '{ ';
      keys.forEach((k, i) => { value(k, o[k]); if (i < keys.length - 1) out += ', '; });
      out += ' }';
    } else {
      out += '{\n';
      indent++;
      keys.forEach((k, i) => { out += tabs(); value(k, o[k]); if (i < keys.length - 1) out += ',\n'; });
      indent--;
      out += '\n' + tabs() + '}';
    }
  }

  function array(name, a, forceMulti) {
    if (a.length === 0) { out += label(name) + '[]'; return; }
    out += label(name);
    const first = a[0];
    if (isNum(first) && !forceMulti && a.length > MAX) {
      // A grid of numbers, 35 to a line (an exact multiple of 35 leaves an
      // indented empty line at the end, as LDtk does).
      out += '[\n';
      indent++;
      out += tabs();
      let n = 0;
      a.forEach((e, i) => {
        value(null, e);
        if (i < a.length - 1) out += ',';
        if (++n >= 35) { out += '\n' + tabs(); n = 0; }
      });
      indent--;
      out += '\n' + tabs() + ']';
    } else if (estimate(a) <= MAX && !forceMulti) {
      const sp = isNum(first) ? '' : typeof first === 'boolean' ? (a.length > 5 ? '' : ' ') : (a.length === 1 ? '' : ' ');
      out += '[' + sp;
      a.forEach((e, i) => { value(null, e); if (i < a.length - 1) out += ',' + sp; });
      out += sp + ']';
    } else {
      out += '[\n';
      indent++;
      a.forEach((e, i) => { out += tabs(); value(null, e); if (i < a.length - 1) out += ',\n'; });
      indent--;
      out += '\n' + tabs() + ']';
    }
  }

  // LDtk passes the header separately, which forces the root onto many lines.
  const root = json !== null && typeof json === 'object' && !Array.isArray(json) && '__header__' in json;
  value(null, json, root);
  return out;
}
