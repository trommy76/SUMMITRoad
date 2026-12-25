// A small event parser, enough for GPX and TCX: calls open(name, attrs) and close(name, text).
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? m;
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code <= 0x10FFFF ? String.fromCodePoint(code) : m;
});

/** Returns false if the document is not well-formed enough to trust. */
export function parseXML(xml, open, close) {
  const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|(<)/g;
  const stack = [];
  let text = '', seen = false, m;
  while ((m = token.exec(xml))) {
    const [, cdata, closing, name, rawAttrs, selfClosing, chars, stray] = m;
    if (stray) return false;
    if (cdata !== undefined) text += cdata;
    else if (chars !== undefined) text += decode(chars);
    else if (name !== undefined) {
      if (closing) {
        if (stack.pop() !== name) return false;
        close(name, text.trim());
      } else {
        const attrs = {};
        for (const a of rawAttrs.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3]);
        seen = true;
        open(name, attrs);
        if (selfClosing) close(name, '');
        else stack.push(name);
      }
      text = '';
    }
  }
  return seen && stack.length === 0;
}
