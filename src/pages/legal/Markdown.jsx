import React from 'react';
import { Link } from 'react-router-dom';
import './legal.css';

/**
 * Markdown volontairement réduit, pour les pages légales.
 *
 * Le texte vient de la base et s'affiche à des visiteurs non connectés : il ne
 * produit que des éléments React, jamais de HTML brut, et un lien n'est rendu
 * que vers une adresse web, un e-mail, un téléphone ou une page de
 * l'application. Tout le reste s'affiche comme du texte.
 *
 * Syntaxe : ## titre · ### sous-titre · - liste · 1. liste numérotée ·
 * > encadré · **gras** · *italique* · [texte](adresse). Une ligne vide
 * sépare les blocs.
 */

const SAFE_URL = /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i;

// Gras, lien, puis italique : l'ordre compte, `**` ne doit pas être lu comme
// deux italiques vides. Le gras ne se ferme pas sur un `**` suivi d'un autre
// astérisque, pour que « **gras *italique*** » referme d'abord l'italique.
const INLINE = /\*\*(.+?)\*\*(?!\*)|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*\s](?:[^*]*[^*\s])?)\*/g;

const renderInline = (text, keyPrefix = 'i') => {
  const out = [];
  let last = 0;
  let n = 0;
  for (const m of String(text).matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyPrefix}-${n++}`;
    if (m[1] !== undefined) {
      out.push(<strong key={key}>{renderInline(m[1], key)}</strong>);
    } else if (m[2] !== undefined) {
      const href = m[3];
      const label = renderInline(m[2], key);
      if (!SAFE_URL.test(href)) out.push(<React.Fragment key={key}>{label}</React.Fragment>);
      else if (href.startsWith('/')) out.push(<Link key={key} to={href}>{label}</Link>);
      else if (/^https?:/i.test(href)) {
        out.push(<a key={key} href={href} target="_blank" rel="noopener noreferrer">{label}</a>);
      } else out.push(<a key={key} href={href}>{label}</a>);
    } else {
      out.push(<em key={key}>{renderInline(m[4], key)}</em>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
};

/** Découpe le texte en blocs : titres, listes, encadrés, paragraphes. */
const parseBlocks = (source) => {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let cur = null;
  const close = () => { if (cur) blocks.push(cur); cur = null; };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      // Une ligne vide dans un encadré y ouvre un nouveau paragraphe.
      if (cur?.type === 'note' && raw.startsWith('>')) { cur.lines.push(''); continue; }
      close();
      continue;
    }
    let m;
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      close();
      blocks.push({ type: m[1].length === 3 ? 'h3' : 'h2', text: m[2] });
    } else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      if (cur?.type !== 'ul') { close(); cur = { type: 'ul', items: [] }; }
      cur.items.push(m[1]);
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (cur?.type !== 'ol') { close(); cur = { type: 'ol', items: [] }; }
      cur.items.push(m[1]);
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      if (cur?.type !== 'note') { close(); cur = { type: 'note', lines: [] }; }
      cur.lines.push(m[1]);
    } else if (cur?.type === 'ul' || cur?.type === 'ol') {
      // Ligne de suite d'un élément de liste.
      cur.items[cur.items.length - 1] += ` ${line.trim()}`;
    } else if (cur?.type === 'note') {
      cur.lines.push(line.trim());
    } else {
      if (cur?.type !== 'p') { close(); cur = { type: 'p', lines: [] }; }
      cur.lines.push(line.trim());
    }
  }
  close();
  return blocks;
};

/** Regroupe les lignes d'un encadré en paragraphes. */
const noteParagraphs = (lines) =>
  lines.reduce((acc, l) => {
    if (l === '') acc.push([]);
    else acc[acc.length - 1].push(l);
    return acc;
  }, [[]]).filter(p => p.length).map(p => p.join(' '));

const Markdown = ({ source }) => (
  <>
    {parseBlocks(source).map((b, i) => {
      const k = `b${i}`;
      switch (b.type) {
        case 'h2': return <h2 key={k}>{renderInline(b.text, k)}</h2>;
        case 'h3': return <h3 key={k}>{renderInline(b.text, k)}</h3>;
        case 'ul':
          return <ul key={k}>{b.items.map((it, j) => <li key={j}>{renderInline(it, `${k}-${j}`)}</li>)}</ul>;
        case 'ol':
          return <ol key={k}>{b.items.map((it, j) => <li key={j}>{renderInline(it, `${k}-${j}`)}</li>)}</ol>;
        case 'note':
          return (
            <div key={k} className="legal-note">
              {noteParagraphs(b.lines).map((p, j) => <p key={j}>{renderInline(p, `${k}-${j}`)}</p>)}
            </div>
          );
        default:
          return <p key={k}>{renderInline(b.lines.join(' '), k)}</p>;
      }
    })}
  </>
);

export default Markdown;
