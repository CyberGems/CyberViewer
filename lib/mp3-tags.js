'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const zlib = require('node:zlib');

const MAX_COVER_BYTES = 10 * 1024 * 1024;
const ID3V1_FOOTER_BYTES = 128;
// The first read loads a bounded window of the file. A valid ID3v2 tag can be
// larger than that when it carries cover art (up to MAX_COVER_BYTES), so the
// read expands to the declared tag extent only up to this cap. Larger declared
// tags fail cleanly instead of being parsed from a truncated buffer.
const INITIAL_READ_WINDOW_BYTES = 4 * 1024 * 1024;
const MAX_ID3V2_TAG_BYTES = Math.max(INITIAL_READ_WINDOW_BYTES, MAX_COVER_BYTES + 4 * 1024 * 1024);
const DEFAULT_POPM_EMAIL = 'Windows Media Player 9 Series';
const POPM_WRITE_BYTES = [0, 1, 64, 128, 196, 255];

/**
 * Canonical 192-entry ID3v1 / Winamp genre table (indices 0..191).
 */
const ID3V1_GENRES = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop',
  'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap',
  'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks',
  'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance',
  'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise',
  'AlternRock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock',
  'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream',
  'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle',
  'Native American', 'Cabaret', 'New Wave', 'Psychadelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi',
  'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock',
  'Folk', 'Folk-Rock', 'National Folk', 'Swing', 'Fast Fusion', 'Bebob', 'Latin', 'Revival',
  'Celtic', 'Bluegrass', 'Avantgarde', 'Gothic Rock', 'Progressive Rock', 'Psychedelic Rock', 'Symphonic Rock', 'Slow Rock',
  'Big Band', 'Chorus', 'Easy Listening', 'Acoustic', 'Humour', 'Speech', 'Chanson', 'Opera',
  'Chamber Music', 'Sonata', 'Symphony', 'Booty Bass', 'Primus', 'Porn Groove', 'Satire', 'Slow Jam',
  'Club', 'Tango', 'Samba', 'Folklore', 'Ballad', 'Power Ballad', 'Rhythmic Soul', 'Freestyle',
  'Duet', 'Punk Rock', 'Drum Solo', 'A capella', 'Euro-House', 'Dance Hall', 'Goa', 'Drum & Bass',
  'Club-House', 'Hardcore', 'Terror', 'Indie', 'BritPop', 'Negerpunk', 'Polsk Punk', 'Beat',
  'Christian Gangsta Rap', 'Heavy Metal', 'Black Metal', 'Crossover', 'Contemporary Christian', 'Christian Rock', 'Merengue', 'Salsa',
  'Thrash Metal', 'Anime', 'JPop', 'Synthpop', 'Abstract', 'Art Rock', 'Baroque', 'Bhangra',
  'Big Beat', 'Breakbeat', 'Chillout', 'Downtempo', 'Dub', 'EBM', 'Eclectic', 'Electro',
  'Electroclash', 'Emo', 'Experimental', 'Garage', 'Global', 'IDM', 'Illbient', 'Industro-Goth',
  'Jam Band', 'Krautrock', 'Leftfield', 'Lounge', 'Math Rock', 'New Romantic', 'Nu-Breakz', 'Post-Punk',
  'Post-Rock', 'Psytrance', 'Shoegaze', 'Space Rock', 'Trop Rock', 'World Music', 'Neoclassical', 'Audiobook',
  'Audio Theatre', 'Neue Deutsche Welle', 'Podcast', 'Indie Rock', 'G-Funk', 'Dubstep', 'Garage Rock', 'Psybient'
];

const GENRE_INDEX_BY_LOWER = new Map(ID3V1_GENRES.map((name, index) => [name.toLowerCase(), index]));

const MOOD_PRESETS = [
  'Aggressive', 'Ambient', 'Angry', 'Calm', 'Cheerful', 'Chill', 'Dark',
  'Dramatic', 'Dreamy', 'Energetic', 'Epic', 'Happy', 'Melancholic',
  'Mysterious', 'Nostalgic', 'Peaceful', 'Romantic', 'Sad', 'Upbeat', 'Uplifting'
];

const V22_TO_V23 = {
  TT2: 'TIT2',
  TP1: 'TPE1',
  TAL: 'TALB',
  TRK: 'TRCK',
  TPA: 'TPOS',
  TCO: 'TCON',
  TYE: 'TYER',
  TDA: 'TDAT',
  TIM: 'TIME',
  COM: 'COMM',
  TP2: 'TPE2',
  TCR: 'TCOP',
  TPB: 'TPUB',
  TCM: 'TCOM',
  TP3: 'TPE3',
  TEN: 'TENC',
  TKE: 'TKEY',
  TBP: 'TBPM',
  TCP: 'TCMP',
  ULT: 'USLT',
  PIC: 'APIC',
  WXX: 'WXXX',
  TXX: 'TXXX',
  POP: 'POPM',
  WAR: 'WOAR',
  WAF: 'WOAF',
  WAS: 'WOAS',
  WCM: 'WCOM',
  WCP: 'WCOP',
  WPB: 'WPUB',
  TSS: 'TSSE',
  UFI: 'UFID',
  CNT: 'PCNT'
};

const KNOWN_FRAME_LABELS = {
  TXXX: 'User text',
  WXXX: 'User URL',
  COMM: 'Comment',
  USLT: 'Lyrics',
  PRIV: 'Private data',
  GEOB: 'Encapsulated object',
  UFID: 'Unique file ID',
  PCNT: 'Play counter',
  TDRC: 'Recording time',
  TDOR: 'Original release time',
  TDRL: 'Release time',
  TSSE: 'Encoder settings',
  TSOP: 'Artist sort',
  TSOA: 'Album sort',
  TSOT: 'Title sort',
  TSO2: 'Album artist sort',
  TSOC: 'Composer sort',
  TLEN: 'Length',
  TMED: 'Media type',
  TOAL: 'Original album',
  TOPE: 'Original artist',
  TOLY: 'Original lyricist',
  TEXT: 'Lyricist',
  TIT1: 'Content group',
  TIT3: 'Subtitle',
  TRSN: 'Internet radio station',
  TRSO: 'Internet radio owner',
  WOAF: 'Official audio file URL',
  WOAR: 'Official artist URL',
  WOAS: 'Official audio source URL',
  WCOM: 'Commercial URL',
  WCOP: 'Copyright URL',
  WPUB: 'Publisher URL',
  MCDI: 'Music CD identifier',
  SYLT: 'Synchronized lyrics',
  RVA2: 'Relative volume adjustment',
  ETCO: 'Event timing codes',
  AENC: 'Audio encryption'
};

function emptyId3v1() {
  return {
    present: false,
    version: '1.1',
    track: '',
    title: '',
    artist: '',
    album: '',
    genre: '',
    year: '',
    comment: ''
  };
}

function emptyId3v2() {
  return {
    present: false,
    version: '',
    track: '',
    trackTotal: '',
    disk: '',
    diskTotal: '',
    title: '',
    artist: '',
    album: '',
    genre: '',
    year: '',
    comment: '',
    url: '',
    albumArtist: '',
    copyright: '',
    publisher: '',
    composer: '',
    conductor: '',
    encodedBy: '',
    mood: '',
    catalog: '',
    isrc: '',
    userRating: '0',
    key: '',
    trackGain: '',
    bpm: '',
    albumGain: '',
    compilation: false,
    lyrics: '',
    cover: null
  };
}

function readSynchsafe32(buf, offset) {
  return ((buf[offset] & 0x7f) << 21)
    | ((buf[offset + 1] & 0x7f) << 14)
    | ((buf[offset + 2] & 0x7f) << 7)
    | (buf[offset + 3] & 0x7f);
}

function writeSynchsafe32(value) {
  const b = Buffer.alloc(4);
  b[0] = (value >>> 21) & 0x7f;
  b[1] = (value >>> 14) & 0x7f;
  b[2] = (value >>> 7) & 0x7f;
  b[3] = value & 0x7f;
  return b;
}

function removeUnsync(buf) {
  const out = [];
  for (let i = 0; i < buf.length; i++) {
    out.push(buf[i]);
    if (buf[i] === 0xff && i + 1 < buf.length && buf[i + 1] === 0x00) {
      i++;
    }
  }
  return Buffer.from(out);
}

function stripNulls(str) {
  return String(str || '').replace(/\0+$/, '');
}

function swap16(buf) {
  const len = buf.length - (buf.length % 2);
  const out = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 2) {
    out[i] = buf[i + 1];
    out[i + 1] = buf[i];
  }
  return out;
}

function decodeTextBytes(encoding, buf) {
  if (!buf || !buf.length) return '';
  if (encoding === 0) {
    return stripNulls(buf.toString('latin1'));
  }
  if (encoding === 1) {
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      return stripNulls(buf.subarray(2).toString('utf16le'));
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      return stripNulls(swap16(buf.subarray(2)).toString('utf16le'));
    }
    return stripNulls(buf.toString('utf16le'));
  }
  if (encoding === 2) {
    return stripNulls(swap16(buf).toString('utf16le'));
  }
  return stripNulls(buf.toString('utf8'));
}

function findNullTerminated(buf, start, encoding) {
  if (encoding === 1 || encoding === 2) {
    let i = start;
    while (i + 1 < buf.length) {
      if (buf[i] === 0 && buf[i + 1] === 0) {
        return { end: i, next: i + 2 };
      }
      i += 2;
    }
    return { end: buf.length, next: buf.length };
  }
  const idx = buf.indexOf(0, start);
  if (idx === -1) return { end: buf.length, next: buf.length };
  return { end: idx, next: idx + 1 };
}

function decodeTextFrame(payload) {
  if (!payload || !payload.length) return '';
  const enc = payload[0];
  if (enc > 3) return stripNulls(payload.toString('latin1')).trim();
  const data = payload.subarray(1);
  // ID3v2.4 supports multiple null-separated values in text frames
  if (enc === 1 || enc === 2) {
    const raw = decodeTextBytes(enc, data);
    return raw.split('\0').filter(Boolean).join(' / ').trim();
  }
  const raw = decodeTextBytes(enc, data);
  return raw.split('\0').filter(Boolean).join(' / ').trim();
}

function parseGenreText(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^\d+$/.test(value)) {
    const idx = Number(value);
    return idx >= 0 && idx < ID3V1_GENRES.length ? ID3V1_GENRES[idx] : value;
  }
  const refMatch = /^\((\d+)\)(.*)$/.exec(value);
  if (refMatch) {
    const idx = Number(refMatch[1]);
    const rest = refMatch[2].trim();
    const mapped = idx >= 0 && idx < ID3V1_GENRES.length ? ID3V1_GENRES[idx] : '';
    if (!rest) return mapped || value;
    if (mapped && rest.toLowerCase() === mapped.toLowerCase()) return mapped;
    return rest;
  }
  if (/^\(RX\)$/i.test(value)) return 'Remix';
  if (/^\(CR\)$/i.test(value)) return 'Cover';
  return value;
}

function splitSlashPair(raw) {
  const text = String(raw || '').trim();
  if (!text) return ['', ''];
  const idx = text.indexOf('/');
  if (idx === -1) return [text, ''];
  return [text.slice(0, idx).trim(), text.slice(idx + 1).trim()];
}

function popmByteToRating(byteVal) {
  const n = Number(byteVal) || 0;
  if (n <= 0) return '0';
  if (n <= 31) return '1';
  if (n <= 95) return '2';
  if (n <= 159) return '3';
  if (n <= 223) return '4';
  return '5';
}

function ratingToPopmByte(ratingStr) {
  const n = Math.max(0, Math.min(5, Math.round(Number(ratingStr) || 0)));
  return POPM_WRITE_BYTES[n];
}

function isPureLatin1Ascii(str) {
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

function encodeText(str, forceLatin1 = false) {
  const text = String(str || '');
  if (forceLatin1 || isPureLatin1Ascii(text)) {
    return { encoding: 0, bytes: Buffer.from(text, 'latin1') };
  }
  const bom = Buffer.from([0xff, 0xfe]);
  return { encoding: 1, bytes: Buffer.concat([bom, Buffer.from(text, 'utf16le')]) };
}

function encodeNullTerm(str, encoding) {
  const text = String(str || '');
  if (encoding === 0) {
    return Buffer.concat([Buffer.from(text, 'latin1'), Buffer.from([0x00])]);
  }
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le'), Buffer.from([0x00, 0x00])]);
}

function makeTextFrame(frameId, text) {
  const value = String(text || '');
  if (!value) return null;
  const { encoding, bytes } = encodeText(value);
  return { frameId, payload: Buffer.concat([Buffer.from([encoding]), bytes]) };
}

function makeTxxxFrame(description, value) {
  const val = String(value || '');
  if (!val) return null;
  const forceLatin1 = isPureLatin1Ascii(description) && isPureLatin1Ascii(val);
  const encoding = forceLatin1 ? 0 : 1;
  const descBuf = encodeNullTerm(description, encoding);
  const valBuf = encoding === 0
    ? Buffer.from(val, 'latin1')
    : Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(val, 'utf16le')]);
  return { frameId: 'TXXX', payload: Buffer.concat([Buffer.from([encoding]), descBuf, valBuf]) };
}

function makeCommFrame(text, lang = 'eng', description = '') {
  const val = String(text || '');
  if (!val) return null;
  const forceLatin1 = isPureLatin1Ascii(description) && isPureLatin1Ascii(val);
  const encoding = forceLatin1 ? 0 : 1;
  const langBuf = Buffer.from((lang || 'eng').padEnd(3, ' ').slice(0, 3), 'latin1');
  const descBuf = encodeNullTerm(description, encoding);
  const valBuf = encoding === 0
    ? Buffer.from(val, 'latin1')
    : Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(val, 'utf16le')]);
  return { frameId: 'COMM', payload: Buffer.concat([Buffer.from([encoding]), langBuf, descBuf, valBuf]) };
}

function makeUsltFrame(text, lang = 'eng', description = '') {
  const val = String(text || '');
  if (!val) return null;
  const forceLatin1 = isPureLatin1Ascii(description) && isPureLatin1Ascii(val);
  const encoding = forceLatin1 ? 0 : 1;
  const langBuf = Buffer.from((lang || 'eng').padEnd(3, ' ').slice(0, 3), 'latin1');
  const descBuf = encodeNullTerm(description, encoding);
  const valBuf = encoding === 0
    ? Buffer.from(val, 'latin1')
    : Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(val, 'utf16le')]);
  return { frameId: 'USLT', payload: Buffer.concat([Buffer.from([encoding]), langBuf, descBuf, valBuf]) };
}

function makeWxxxFrame(url, description = '') {
  const val = String(url || '').trim();
  if (!val) return null;
  const encoding = isPureLatin1Ascii(description) ? 0 : 1;
  const descBuf = encodeNullTerm(description, encoding);
  const urlBuf = Buffer.from(val, 'latin1');
  return { frameId: 'WXXX', payload: Buffer.concat([Buffer.from([encoding]), descBuf, urlBuf]) };
}

function makePopmFrame(ratingStr, email = DEFAULT_POPM_EMAIL, counterBytes = null) {
  const ratingByte = ratingToPopmByte(ratingStr);
  if (ratingByte === 0 && !counterBytes?.length) return null;
  const emailBuf = Buffer.concat([Buffer.from(String(email || DEFAULT_POPM_EMAIL), 'latin1'), Buffer.from([0x00])]);
  const parts = [emailBuf, Buffer.from([ratingByte])];
  if (counterBytes && counterBytes.length) parts.push(Buffer.from(counterBytes));
  return { frameId: 'POPM', payload: Buffer.concat(parts) };
}

function makeApicFrame(mime, imageBuffer, pictureType = 3, description = '') {
  const safeMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
  const encoding = isPureLatin1Ascii(description) ? 0 : 1;
  const mimeBuf = Buffer.concat([Buffer.from(safeMime, 'latin1'), Buffer.from([0x00])]);
  const typeBuf = Buffer.from([pictureType & 0xff]);
  const descBuf = encodeNullTerm(description, encoding);
  return {
    frameId: 'APIC',
    payload: Buffer.concat([Buffer.from([encoding]), mimeBuf, typeBuf, descBuf, imageBuffer])
  };
}

function serializeV23Frame(frameId, payload) {
  const header = Buffer.alloc(10);
  header.write(frameId.slice(0, 4).padEnd(4, ' '), 0, 4, 'latin1');
  header.writeUInt32BE(payload.length, 4);
  header[8] = 0;
  header[9] = 0;
  return Buffer.concat([header, payload]);
}

function parseId3v1(buf) {
  if (!buf || buf.length < 128) return emptyId3v1();
  const tail = buf.subarray(buf.length - 128);
  if (tail[0] !== 0x54 || tail[1] !== 0x41 || tail[2] !== 0x47) return emptyId3v1();
  const readField = (start, end) => tail.subarray(start, end).toString('latin1').split('\0')[0].replace(/\s+$/, '');
  const title = readField(3, 33);
  const artist = readField(33, 63);
  const album = readField(63, 93);
  const year = readField(93, 97);
  const isV11 = tail[125] === 0 && tail[126] !== 0;
  const comment = isV11 ? readField(97, 125) : readField(97, 127);
  const track = isV11 ? String(tail[126]) : '';
  const genreByte = tail[127];
  const genre = genreByte < ID3V1_GENRES.length ? ID3V1_GENRES[genreByte] : '';
  return {
    present: true,
    version: isV11 ? '1.1' : '1.0',
    track,
    title,
    artist,
    album,
    genre,
    year,
    comment
  };
}

function parseSingleId3v2Block(buf, startOffset) {
  if (startOffset + 10 > buf.length) return null;
  if (buf[startOffset] !== 0x49 || buf[startOffset + 1] !== 0x44 || buf[startOffset + 2] !== 0x33) {
    return null;
  }
  const verMajor = buf[startOffset + 3];
  const verMinor = buf[startOffset + 4];
  const flags = buf[startOffset + 5];
  if (![2, 3, 4].includes(verMajor)) return null;
  const tagBodySize = readSynchsafe32(buf, startOffset + 6);
  const declaredEnd = startOffset + 10 + tagBodySize;
  const tagEnd = Math.min(buf.length, declaredEnd);
  let body = buf.subarray(startOffset + 10, tagEnd);

  const globalUnsync = (flags & 0x80) !== 0;
  const hasExtended = (flags & 0x40) !== 0;

  if (globalUnsync && verMajor < 4) {
    body = removeUnsync(body);
  }

  let cursor = 0;
  if (hasExtended && verMajor >= 3 && cursor + 4 <= body.length) {
    if (verMajor === 3) {
      const extSize = body.readUInt32BE(cursor);
      cursor += 4 + extSize;
    } else {
      const extSize = readSynchsafe32(body, cursor);
      cursor += extSize;
    }
  }

  const frames = [];
  while (cursor < body.length) {
    if (body[cursor] === 0) break; // Padding
    if (verMajor === 2) {
      if (cursor + 6 > body.length) break;
      const rawId = body.subarray(cursor, cursor + 3).toString('latin1');
      if (!/^[A-Z0-9]{3}$/.test(rawId)) break;
      const size = (body[cursor + 3] << 16) | (body[cursor + 4] << 8) | body[cursor + 5];
      cursor += 6;
      if (size < 0 || cursor + size > body.length) break;
      let payload = body.subarray(cursor, cursor + size);
      cursor += size;
      const mappedId = V22_TO_V23[rawId] || null;
      if (rawId === 'PIC' && payload.length >= 6) {
        const enc = payload[0];
        const fmt = payload.subarray(1, 4).toString('latin1').toUpperCase();
        const mime = fmt === 'PNG' ? 'image/png' : 'image/jpeg';
        const picType = payload[4];
        const rest = payload.subarray(5);
        payload = Buffer.concat([
          Buffer.from([enc]),
          Buffer.from(mime, 'latin1'),
          Buffer.from([0x00, picType]),
          rest
        ]);
      }
      frames.push({ rawId, frameId: mappedId || rawId, payload, canKeepInV23: !!mappedId });
      continue;
    }

    if (cursor + 10 > body.length) break;
    const frameId = body.subarray(cursor, cursor + 4).toString('latin1');
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
    const rawSize = verMajor === 4
      ? readSynchsafe32(body, cursor + 4)
      : body.readUInt32BE(cursor + 4);
    const frameFlags2 = body[cursor + 9];
    cursor += 10;
    if (rawSize < 0 || cursor + rawSize > body.length) break;
    let payload = body.subarray(cursor, cursor + rawSize);
    cursor += rawSize;

    const encrypted = verMajor === 3 ? (frameFlags2 & 0x40) !== 0 : (frameFlags2 & 0x04) !== 0;
    if (encrypted) {
      frames.push({ rawId: frameId, frameId, payload, canKeepInV23: false });
      continue;
    }

    const frameUnsync = verMajor === 4 && (globalUnsync || (frameFlags2 & 0x02) !== 0);
    if (frameUnsync) {
      payload = removeUnsync(payload);
    }

    const hasDataLen = verMajor === 4 && (frameFlags2 & 0x01) !== 0;
    const compressed = verMajor === 3 ? (frameFlags2 & 0x80) !== 0 : (frameFlags2 & 0x08) !== 0;
    if (compressed) {
      const skip = verMajor === 3 ? 4 : (hasDataLen ? 4 : 0);
      try {
        if (payload.length > skip) {
          payload = zlib.inflateSync(payload.subarray(skip));
        }
      } catch (_) {
        frames.push({ rawId: frameId, frameId, payload, canKeepInV23: false });
        continue;
      }
    } else if (hasDataLen && payload.length >= 4) {
      payload = payload.subarray(4);
    }

    frames.push({ rawId: frameId, frameId, payload, canKeepInV23: true });
  }

  return {
    version: `2.${verMajor}.${verMinor}`,
    major: verMajor,
    tagBodySize,
    nextOffset: tagEnd,
    declaredEnd,
    // The declared tag size runs past the end of the buffer: the file is
    // truncated or the header is corrupt, so the real audio start is unknown.
    truncated: declaredEnd > buf.length,
    frames
  };
}

function parseCommOrUslt(payload) {
  if (!payload || payload.length < 4) return null;
  const enc = payload[0];
  if (enc > 3) return null;
  const lang = payload.subarray(1, 4).toString('latin1');
  const term = findNullTerminated(payload, 4, enc);
  const description = decodeTextBytes(enc, payload.subarray(4, term.end)).trim();
  const text = decodeTextBytes(enc, payload.subarray(term.next)).trim();
  return { lang, description, text };
}

function parseWxxx(payload) {
  if (!payload || payload.length < 2) return null;
  const enc = payload[0];
  if (enc > 3) return null;
  const term = findNullTerminated(payload, 1, enc);
  const description = decodeTextBytes(enc, payload.subarray(1, term.end)).trim();
  const url = stripNulls(payload.subarray(term.next).toString('latin1')).trim();
  return { description, url };
}

function parseTxxx(payload) {
  if (!payload || payload.length < 2) return null;
  const enc = payload[0];
  if (enc > 3) return null;
  const term = findNullTerminated(payload, 1, enc);
  const description = decodeTextBytes(enc, payload.subarray(1, term.end)).trim();
  const value = decodeTextBytes(enc, payload.subarray(term.next)).trim();
  return { description, value };
}

function parsePopm(payload) {
  if (!payload || payload.length < 2) return null;
  const nul = payload.indexOf(0);
  if (nul === -1 || nul + 1 >= payload.length) return null;
  const email = payload.subarray(0, nul).toString('latin1');
  const ratingByte = payload[nul + 1];
  const counterBytes = payload.subarray(nul + 2);
  return { email, ratingByte, counterBytes };
}

function parseApic(payload) {
  if (!payload || payload.length < 4) return null;
  const enc = payload[0];
  if (enc > 3) return null;
  const mimeEnd = payload.indexOf(0, 1);
  if (mimeEnd === -1 || mimeEnd + 1 >= payload.length) return null;
  let mime = payload.subarray(1, mimeEnd).toString('latin1').trim().toLowerCase();
  if (mime === 'jpg' || mime === 'image/jpg') mime = 'image/jpeg';
  if (mime === 'png') mime = 'image/png';
  if (!mime.startsWith('image/')) mime = 'image/jpeg';
  const pictureType = payload[mimeEnd + 1];
  const descTerm = findNullTerminated(payload, mimeEnd + 2, enc);
  const description = decodeTextBytes(enc, payload.subarray(mimeEnd + 2, descTerm.end)).trim();
  const data = payload.subarray(descTerm.next);
  if (!data.length) return null;
  return { mime, pictureType, description, data };
}

function describeUnknownFrame(frame) {
  const id = frame.frameId;
  let label = KNOWN_FRAME_LABELS[id] || id;
  let preview = '';
  let isBinary = true;

  if (id === 'TXXX') {
    const parsed = parseTxxx(frame.payload);
    if (parsed) {
      label = parsed.description ? `TXXX (${parsed.description})` : 'TXXX';
      preview = parsed.value;
      isBinary = false;
    }
  } else if (id === 'WXXX') {
    const parsed = parseWxxx(frame.payload);
    if (parsed) {
      label = parsed.description ? `WXXX (${parsed.description})` : 'WXXX';
      preview = parsed.url;
      isBinary = false;
    }
  } else if (id === 'COMM') {
    const parsed = parseCommOrUslt(frame.payload);
    if (parsed) {
      label = parsed.description ? `COMM (${parsed.description})` : 'COMM';
      preview = parsed.text;
      isBinary = false;
    }
  } else if (id === 'USLT') {
    const parsed = parseCommOrUslt(frame.payload);
    if (parsed) {
      label = parsed.description ? `USLT (${parsed.description})` : 'USLT';
      preview = parsed.text.slice(0, 120);
      isBinary = false;
    }
  } else if (id.startsWith('T')) {
    preview = decodeTextFrame(frame.payload);
    isBinary = false;
  } else if (id.startsWith('W')) {
    preview = stripNulls(frame.payload.toString('latin1')).trim();
    isBinary = false;
  } else if (id === 'PRIV') {
    const nul = frame.payload.indexOf(0);
    const owner = nul > 0 ? frame.payload.subarray(0, nul).toString('latin1') : '';
    if (owner) label = `PRIV (${owner})`;
  } else if (id === 'UFID') {
    const nul = frame.payload.indexOf(0);
    const owner = nul > 0 ? frame.payload.subarray(0, nul).toString('latin1') : '';
    if (owner) label = `UFID (${owner})`;
  }

  return {
    label,
    preview: preview.length > 120 ? preview.slice(0, 117) + '...' : preview,
    size: frame.payload.length,
    isBinary
  };
}

function parseId3v2(buf) {
  let cursor = 0;
  let primary = null;
  let truncated = false;
  let declaredEnd = 0;
  const allFrames = [];
  for (let i = 0; i < 8; i++) {
    const block = parseSingleId3v2Block(buf, cursor);
    if (!block) break;
    if (!primary) primary = block;
    truncated = truncated || block.truncated;
    declaredEnd = Math.max(declaredEnd, block.declaredEnd);
    allFrames.push(...block.frames);
    cursor = block.nextOffset;
  }
  if (!primary) {
    return {
      present: false,
      audioStart: 0,
      existingBodySize: 0,
      data: emptyId3v2(),
      unknownFields: [],
      _internal: { apicFrames: [], unknownFrames: [], popmMeta: null, commMeta: null, usltMeta: null, truncated: false, declaredEnd: 0 }
    };
  }

  const data = emptyId3v2();
  data.present = true;
  data.version = primary.version;

  const commCandidates = [];
  const usltCandidates = [];
  const wxxxCandidates = [];
  const urlFallbacks = [];
  const apicFrames = [];
  const unknownFrames = [];
  let popmMeta = null;
  let tdrcValue = '';
  const occurrence = new Map();

  const recordUnknown = (frame) => {
    const count = (occurrence.get(frame.frameId) || 0) + 1;
    occurrence.set(frame.frameId, count);
    const id = `${frame.frameId}#${count}`;
    const info = describeUnknownFrame(frame);
    unknownFrames.push({
      id,
      frameId: frame.frameId,
      label: info.label,
      preview: info.preview,
      size: info.size,
      isBinary: info.isBinary,
      canKeepInV23: frame.canKeepInV23,
      payload: frame.payload
    });
  };

  for (const frame of allFrames) {
    const id = frame.frameId;
    if (id === 'TRCK') {
      const [tr, tot] = splitSlashPair(decodeTextFrame(frame.payload));
      if (!data.track) data.track = tr;
      if (!data.trackTotal) data.trackTotal = tot;
    } else if (id === 'TPOS') {
      const [dk, tot] = splitSlashPair(decodeTextFrame(frame.payload));
      if (!data.disk) data.disk = dk;
      if (!data.diskTotal) data.diskTotal = tot;
    } else if (id === 'TIT2') {
      if (!data.title) data.title = decodeTextFrame(frame.payload);
    } else if (id === 'TPE1') {
      if (!data.artist) data.artist = decodeTextFrame(frame.payload);
    } else if (id === 'TALB') {
      if (!data.album) data.album = decodeTextFrame(frame.payload);
    } else if (id === 'TCON') {
      if (!data.genre) data.genre = parseGenreText(decodeTextFrame(frame.payload));
    } else if (id === 'TYER') {
      if (!data.year) data.year = decodeTextFrame(frame.payload);
    } else if (id === 'TDRC') {
      if (!tdrcValue) tdrcValue = decodeTextFrame(frame.payload);
    } else if (id === 'TPE2') {
      if (!data.albumArtist) data.albumArtist = decodeTextFrame(frame.payload);
    } else if (id === 'TCOP') {
      if (!data.copyright) data.copyright = decodeTextFrame(frame.payload);
    } else if (id === 'TPUB') {
      if (!data.publisher) data.publisher = decodeTextFrame(frame.payload);
    } else if (id === 'TCOM') {
      if (!data.composer) data.composer = decodeTextFrame(frame.payload);
    } else if (id === 'TPE3') {
      if (!data.conductor) data.conductor = decodeTextFrame(frame.payload);
    } else if (id === 'TENC') {
      if (!data.encodedBy) data.encodedBy = decodeTextFrame(frame.payload);
    } else if (id === 'TMOO') {
      if (!data.mood) data.mood = decodeTextFrame(frame.payload);
    } else if (id === 'TSRC') {
      if (!data.isrc) data.isrc = decodeTextFrame(frame.payload);
    } else if (id === 'TKEY') {
      if (!data.key) data.key = decodeTextFrame(frame.payload);
    } else if (id === 'TBPM') {
      if (!data.bpm) data.bpm = decodeTextFrame(frame.payload);
    } else if (id === 'TCMP') {
      const v = decodeTextFrame(frame.payload).toLowerCase();
      data.compilation = v === '1' || v === 'true';
    } else if (id === 'COMM') {
      const parsed = parseCommOrUslt(frame.payload);
      if (parsed) commCandidates.push({ frame, parsed });
      else recordUnknown(frame);
    } else if (id === 'USLT') {
      const parsed = parseCommOrUslt(frame.payload);
      if (parsed) usltCandidates.push({ frame, parsed });
      else recordUnknown(frame);
    } else if (id === 'WXXX') {
      const parsed = parseWxxx(frame.payload);
      if (parsed) wxxxCandidates.push({ frame, parsed });
      else recordUnknown(frame);
    } else if (['WOAF', 'WOAR', 'WOAS', 'WCOM', 'WCOP'].includes(id)) {
      urlFallbacks.push({ frame, url: stripNulls(frame.payload.toString('latin1')).trim() });
    } else if (id === 'TXXX') {
      const parsed = parseTxxx(frame.payload);
      if (!parsed) {
        recordUnknown(frame);
        continue;
      }
      const key = parsed.description.toUpperCase();
      if (key === 'MOOD' && !data.mood) data.mood = parsed.value;
      else if ((key === 'CATALOGNUMBER' || key === 'CATALOG') && !data.catalog) data.catalog = parsed.value;
      else if (key === 'REPLAYGAIN_TRACK_GAIN' && !data.trackGain) data.trackGain = parsed.value;
      else if (key === 'REPLAYGAIN_ALBUM_GAIN' && !data.albumGain) data.albumGain = parsed.value;
      else recordUnknown(frame);
    } else if (id === 'POPM') {
      const parsed = parsePopm(frame.payload);
      if (parsed && !popmMeta) {
        popmMeta = { email: parsed.email, counterBytes: parsed.counterBytes };
        data.userRating = popmByteToRating(parsed.ratingByte);
      } else {
        recordUnknown(frame);
      }
    } else if (id === 'APIC') {
      const parsed = parseApic(frame.payload);
      if (parsed) apicFrames.push({ frame, parsed });
      else recordUnknown(frame);
    } else {
      recordUnknown(frame);
    }
  }

  if (!data.year && tdrcValue) {
    data.year = tdrcValue.slice(0, 4);
  }

  // Comment: prefer empty description; fallback first non-iTunes COMM; preserve others
  let chosenComm = commCandidates.find(c => c.parsed.description === '');
  if (!chosenComm) {
    chosenComm = commCandidates.find(c => !/^iTun/i.test(c.parsed.description));
  }
  let commMeta = null;
  for (const item of commCandidates) {
    if (item === chosenComm) {
      data.comment = item.parsed.text;
      commMeta = { lang: item.parsed.lang || 'eng', description: item.parsed.description };
    } else {
      recordUnknown(item.frame);
    }
  }

  // Lyrics: prefer empty description; fallback first USLT; preserve others
  const chosenUslt = usltCandidates.find(c => c.parsed.description === '') || usltCandidates[0] || null;
  let usltMeta = null;
  for (const item of usltCandidates) {
    if (item === chosenUslt) {
      data.lyrics = item.parsed.text;
      usltMeta = { lang: item.parsed.lang || 'eng', description: item.parsed.description };
    } else {
      recordUnknown(item.frame);
    }
  }

  // URL: prefer WXXX with empty description, then first WXXX, then WOAF/WOAR/...
  let chosenUrlSource = wxxxCandidates.find(c => c.parsed.description === '') || wxxxCandidates[0] || null;
  if (chosenUrlSource) {
    data.url = chosenUrlSource.parsed.url;
  } else if (urlFallbacks.length) {
    chosenUrlSource = urlFallbacks[0];
    data.url = chosenUrlSource.url;
  }
  for (const item of wxxxCandidates) {
    if (item !== chosenUrlSource) recordUnknown(item.frame);
  }
  for (const item of urlFallbacks) {
    if (item !== chosenUrlSource) recordUnknown(item.frame);
  }

  // Cover art: prefer pictureType 3 (front cover), fallback first APIC
  const chosenCover = apicFrames.find(c => c.parsed.pictureType === 3) || apicFrames[0] || null;
  if (chosenCover && chosenCover.parsed.data.length <= MAX_COVER_BYTES) {
    data.cover = {
      mime: chosenCover.parsed.mime,
      dataUrl: `data:${chosenCover.parsed.mime};base64,${chosenCover.parsed.data.toString('base64')}`,
      size: chosenCover.parsed.data.length,
      description: chosenCover.parsed.description,
      pictureType: chosenCover.parsed.pictureType
    };
  }

  const publicUnknown = unknownFrames.map(({ id, frameId, label, preview, size, isBinary }) => ({
    id, frameId, label, preview, size, isBinary
  }));

  return {
    present: true,
    audioStart: cursor,
    existingBodySize: primary.tagBodySize,
    data,
    unknownFields: publicUnknown,
    _internal: {
      apicFrames,
      unknownFrames,
      popmMeta,
      commMeta,
      usltMeta,
      truncated,
      declaredEnd
    }
  };
}

function parseFilenameToTags(filePath) {
  const base = path.basename(String(filePath || ''), path.extname(String(filePath || ''))).trim();
  if (!base) return { track: '', artist: '', title: '' };

  let work = base;
  let track = '';
  const trackPrefix = /^(\d{1,3})\s*(?:[-.]|\))\s+(.+)$/.exec(work);
  if (trackPrefix) {
    track = String(Number(trackPrefix[1]));
    work = trackPrefix[2].trim();
  }

  const sepIdx = work.indexOf(' - ');
  if (sepIdx > 0) {
    const artist = work.slice(0, sepIdx).trim();
    const title = work.slice(sepIdx + 3).trim();
    return { track, artist, title };
  }
  return { track, artist: '', title: work };
}

async function readFileRange(handle, position, length) {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(buf, offset, length - offset, position + offset);
    if (!bytesRead) throw new Error('Unexpected end of file while reading MP3');
    offset += bytesRead;
  }
  return buf;
}

async function readMp3Slice(filePath) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const stats = await handle.stat();
    const fileSize = stats.size;
    const initialLength = Math.min(fileSize, INITIAL_READ_WINDOW_BYTES);
    let head = await readFileRange(handle, 0, initialLength);
    let id3v2Parsed = parseId3v2(head);

    if (id3v2Parsed._internal.truncated && head.length < fileSize) {
      const declaredEnd = id3v2Parsed._internal.declaredEnd || 0;
      if (declaredEnd > MAX_ID3V2_TAG_BYTES) {
        const error = new Error('The ID3v2 tag is larger than the supported read window');
        error.code = 'EID3V2SIZE';
        throw error;
      }
      const expandedLength = Math.min(declaredEnd, fileSize);
      if (expandedLength > head.length) {
        head = await readFileRange(handle, 0, expandedLength);
        id3v2Parsed = parseId3v2(head);
      }
    }

    const tailLength = Math.min(fileSize, ID3V1_FOOTER_BYTES);
    const tail = fileSize <= head.length
      ? head.subarray(head.length - tailLength)
      : await readFileRange(handle, fileSize - tailLength, tailLength);

    return { stats, fileSize, head, tail, id3v2Parsed };
  } finally {
    await handle.close().catch(() => {});
  }
}

async function readMp3Tags(filePath) {
  const { stats, tail, id3v2Parsed } = await readMp3Slice(filePath);
  const id3v1 = parseId3v1(tail);
  return {
    ok: true,
    filePath,
    size: stats.size,
    modified: stats.mtimeMs,
    id3v1,
    id3v2: id3v2Parsed.data,
    unknownFields: id3v2Parsed.unknownFields
  };
}

function isLosslessId3v1Text(value) {
  const text = String(value == null ? '' : value);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // ID3v1 stores one Latin-1 byte per character. NUL would truncate the
    // value on read, so it is not lossless either.
    if (code > 0xff || code === 0) return false;
  }
  return true;
}

function canEncodeId3v1Losslessly(v1) {
  const source = v1 || {};
  return ['title', 'artist', 'album', 'year', 'comment'].every(field => isLosslessId3v1Text(source[field]));
}

function encodeId3v1Footer(v1) {
  // Only callers that verified the fields fit Latin-1 should reach this point;
  // failing here protects against silently mangling non-Latin-1 text.
  if (!canEncodeId3v1Losslessly(v1)) {
    const error = new Error('ID3v1 fields must be encodable as Latin-1');
    error.code = 'EID3V1ENCODING';
    throw error;
  }
  const buf = Buffer.alloc(128, 0);
  buf.write('TAG', 0, 3, 'latin1');
  const writeLatin = (str, offset, len) => {
    const b = Buffer.from(String(str || ''), 'latin1');
    b.copy(buf, offset, 0, Math.min(b.length, len));
  };
  writeLatin(v1.title, 3, 30);
  writeLatin(v1.artist, 33, 30);
  writeLatin(v1.album, 63, 30);
  writeLatin(String(v1.year || '').slice(0, 4), 93, 4);

  const trackNum = /^\d+$/.test(String(v1.track || '').trim()) ? Number(String(v1.track).trim()) : 0;
  if (trackNum >= 1 && trackNum <= 255) {
    writeLatin(v1.comment, 97, 28);
    buf[125] = 0x00;
    buf[126] = trackNum;
  } else {
    writeLatin(v1.comment, 97, 30);
  }

  const genreName = String(v1.genre || '').trim().toLowerCase();
  const genreIdx = genreName && GENRE_INDEX_BY_LOWER.has(genreName) ? GENRE_INDEX_BY_LOWER.get(genreName) : 255;
  buf[127] = genreIdx;
  return buf;
}

function parseCoverDataUrl(dataUrl) {
  const match = /^data:(image\/(?:jpeg|jpg|png));base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl || '').trim());
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'image/png' ? 'image/png' : 'image/jpeg';
  const buf = Buffer.from(match[2], 'base64');
  if (!buf.length || buf.length > MAX_COVER_BYTES) return null;
  return { mime, buf };
}

function buildId3v2Frames(v2, coverAction, coverData, removeUnknownSet, existingParsed) {
  const frames = [];
  const push = (frame) => { if (frame) frames.push(frame); };

  const clean = (v) => (v == null ? '' : String(v).trim());
  const track = clean(v2.track);
  const trackTotal = clean(v2.trackTotal);
  const trackPair = track ? (trackTotal ? `${track}/${trackTotal}` : track) : (trackTotal ? `0/${trackTotal}` : '');
  if (trackPair) push(makeTextFrame('TRCK', trackPair));

  const disk = clean(v2.disk);
  const diskTotal = clean(v2.diskTotal);
  const diskPair = disk ? (diskTotal ? `${disk}/${diskTotal}` : disk) : (diskTotal ? `0/${diskTotal}` : '');
  if (diskPair) push(makeTextFrame('TPOS', diskPair));

  if (clean(v2.title)) push(makeTextFrame('TIT2', clean(v2.title)));
  if (clean(v2.artist)) push(makeTextFrame('TPE1', clean(v2.artist)));
  if (clean(v2.album)) push(makeTextFrame('TALB', clean(v2.album)));
  if (clean(v2.genre)) push(makeTextFrame('TCON', clean(v2.genre)));
  if (clean(v2.year)) push(makeTextFrame('TYER', clean(v2.year)));

  const commentText = v2.comment != null ? String(v2.comment).replace(/\r\n/g, '\n').trimEnd() : '';
  if (commentText.trim()) {
    const meta = existingParsed._internal.commMeta;
    push(makeCommFrame(commentText, meta?.lang || 'eng', meta?.description || ''));
  }

  if (clean(v2.url)) push(makeWxxxFrame(clean(v2.url), ''));
  if (clean(v2.albumArtist)) push(makeTextFrame('TPE2', clean(v2.albumArtist)));
  if (clean(v2.copyright)) push(makeTextFrame('TCOP', clean(v2.copyright)));
  if (clean(v2.publisher)) push(makeTextFrame('TPUB', clean(v2.publisher)));
  if (clean(v2.composer)) push(makeTextFrame('TCOM', clean(v2.composer)));
  if (clean(v2.conductor)) push(makeTextFrame('TPE3', clean(v2.conductor)));
  if (clean(v2.encodedBy)) push(makeTextFrame('TENC', clean(v2.encodedBy)));
  if (clean(v2.mood)) push(makeTextFrame('TMOO', clean(v2.mood)));
  if (clean(v2.catalog)) push(makeTxxxFrame('CATALOGNUMBER', clean(v2.catalog)));
  if (clean(v2.isrc)) push(makeTextFrame('TSRC', clean(v2.isrc)));

  const ratingNum = Math.max(0, Math.min(5, Math.round(Number(v2.userRating) || 0)));
  if (ratingNum > 0) {
    const meta = existingParsed._internal.popmMeta;
    push(makePopmFrame(String(ratingNum), meta?.email || DEFAULT_POPM_EMAIL, meta?.counterBytes || null));
  }

  if (clean(v2.key)) push(makeTextFrame('TKEY', clean(v2.key)));
  if (clean(v2.trackGain)) push(makeTxxxFrame('REPLAYGAIN_TRACK_GAIN', clean(v2.trackGain)));
  if (clean(v2.bpm)) push(makeTextFrame('TBPM', clean(v2.bpm)));
  if (clean(v2.albumGain)) push(makeTxxxFrame('REPLAYGAIN_ALBUM_GAIN', clean(v2.albumGain)));
  if (v2.compilation) push(makeTextFrame('TCMP', '1'));

  const lyricsText = v2.lyrics != null ? String(v2.lyrics).replace(/\r\n/g, '\n') : '';
  if (lyricsText.trim()) {
    const meta = existingParsed._internal.usltMeta;
    push(makeUsltFrame(lyricsText, meta?.lang || 'eng', meta?.description || ''));
  }

  if (coverAction === 'replace' && coverData) {
    const parsedCover = parseCoverDataUrl(coverData);
    if (!parsedCover) throw new Error('Invalid cover image data');
    push(makeApicFrame(parsedCover.mime, parsedCover.buf, 3, ''));
  } else if (coverAction !== 'remove') {
    for (const apic of existingParsed._internal.apicFrames) {
      push({ frameId: 'APIC', payload: apic.frame.payload });
    }
  }

  for (const unk of existingParsed._internal.unknownFrames) {
    if (removeUnknownSet.has(unk.id)) continue;
    if (!unk.canKeepInV23 || unk.frameId.length !== 4) continue;
    push({ frameId: unk.frameId, payload: unk.payload });
  }

  return frames;
}

function buildId3v2Buffer(frames, existingParsed) {
  if (!frames.length) return Buffer.alloc(0);
  const frameBuffers = frames.map(f => serializeV23Frame(f.frameId, f.payload));
  const framesBody = Buffer.concat(frameBuffers);

  let padding = 512;
  if (existingParsed.present && framesBody.length <= existingParsed.existingBodySize) {
    const diff = existingParsed.existingBodySize - framesBody.length;
    if (diff <= 65536) {
      padding = diff;
    }
  }

  const totalBodySize = framesBody.length + padding;
  const header = Buffer.alloc(10);
  header.write('ID3', 0, 3, 'latin1');
  header[3] = 3; // ID3v2.3.0
  header[4] = 0;
  header[5] = 0;
  writeSynchsafe32(totalBodySize).copy(header, 6);

  return Buffer.concat([header, framesBody, Buffer.alloc(padding, 0)]);
}

async function renameWithRetry(src, dest, attempts = 8, renameFn = fs.promises.rename) {
  for (let i = 0; i < attempts; i++) {
    try {
      await renameFn(src, dest);
      return;
    } catch (error) {
      if (i < attempts - 1 && ['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
        await new Promise(resolve => setTimeout(resolve, 50 * (i + 1)));
        continue;
      }
      throw error;
    }
  }
}

async function unlinkQuietly(targetPath, attempts = 4) {
  for (let i = 0; i < attempts; i++) {
    try {
      await fs.promises.unlink(targetPath);
      return;
    } catch (error) {
      if (error.code === 'ENOENT') return;
      if (i < attempts - 1 && ['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
        await new Promise(resolve => setTimeout(resolve, 40 * (i + 1)));
        continue;
      }
      return;
    }
  }
}

async function writeTaggedTempFile(tmpPath, sourcePath, audioStart, audioLength, id3v2Buf, id3v1Buf, expectedLength) {
  async function* outputChunks() {
    if (id3v2Buf.length) yield id3v2Buf;
    if (audioLength > 0) {
      const audio = fs.createReadStream(sourcePath, {
        start: audioStart,
        end: audioStart + audioLength - 1
      });
      for await (const chunk of audio) yield chunk;
    }
    if (id3v1Buf.length) yield id3v1Buf;
  }
  await pipeline(outputChunks(), fs.createWriteStream(tmpPath));
  const tmpStats = await fs.promises.stat(tmpPath).catch(() => null);
  if (!tmpStats || tmpStats.size !== expectedLength) {
    throw new Error('Incomplete write while saving MP3 file');
  }
}

async function writeFileInPlace(sourcePath, filePath, totalLength, attempts = 5) {
  for (let i = 0; i < attempts; i++) {
    let handle = null;
    let source = null;
    try {
      handle = await fs.promises.open(filePath, 'r+');
      source = await fs.promises.open(sourcePath, 'r');
      const chunk = Buffer.allocUnsafe(Math.min(1024 * 1024, Math.max(1, totalLength)));
      let position = 0;
      while (position < totalLength) {
        const { bytesRead } = await source.read(chunk, 0, Math.min(chunk.length, totalLength - position), position);
        if (!bytesRead) throw new Error('Short read while updating MP3 file');
        let written = 0;
        while (written < bytesRead) {
          const { bytesWritten } = await handle.write(chunk, written, bytesRead - written, position + written);
          if (!bytesWritten) throw new Error('Short write while updating MP3 file');
          written += bytesWritten;
        }
        position += bytesRead;
      }
      await handle.truncate(totalLength);
      await handle.sync().catch(() => {});
      return;
    } catch (error) {
      if (i < attempts - 1 && ['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
        await new Promise(resolve => setTimeout(resolve, 75 * (i + 1)));
        continue;
      }
      throw error;
    } finally {
      if (source) await source.close().catch(() => {});
      if (handle) await handle.close().catch(() => {});
    }
  }
}

function hasAnyV1Content(v1) {
  if (!v1) return false;
  return Boolean(
    String(v1.track || '').trim()
    || String(v1.title || '').trim()
    || String(v1.artist || '').trim()
    || String(v1.album || '').trim()
    || String(v1.genre || '').trim()
    || String(v1.year || '').trim()
    || String(v1.comment || '').trim()
  );
}

async function writeMp3TagsNow(filePath, payload = {}, options = {}) {
  const { fileSize, tail, id3v2Parsed: oldV2 } = await readMp3Slice(filePath);
  const oldV1 = parseId3v1(tail);
  const audioEnd = oldV1.present ? fileSize - ID3V1_FOOTER_BYTES : fileSize;
  const audioStart = Math.min(oldV2.audioStart, audioEnd);
  const audioLength = audioEnd - audioStart;
  const truncated = Boolean(oldV2._internal?.truncated);
  // Never rewrite a file whose audio cannot be located. A truncated ID3v2
  // header (or a tags-only file) would otherwise be saved as tags plus an
  // empty audio payload, destroying the song without a backup.
  if (truncated || audioLength === 0) {
    const error = new Error('The MP3 audio could not be located; the file was left unchanged');
    error.code = 'EAUDIO';
    throw error;
  }

  const removeV2 = Boolean(payload.id3v2 && payload.id3v2.remove);
  let id3v2Buf = Buffer.alloc(0);
  if (!removeV2) {
    const v2Input = payload.id3v2 || {};
    const coverAction = payload.coverAction || 'keep';
    const removeUnknownSet = new Set(Array.isArray(payload.removeUnknownIds) ? payload.removeUnknownIds : []);
    const frames = buildId3v2Frames(v2Input, coverAction, payload.coverData || null, removeUnknownSet, oldV2);
    id3v2Buf = buildId3v2Buffer(frames, oldV2);
    if (id3v2Buf.length > MAX_ID3V2_TAG_BYTES) {
      const error = new Error('The ID3v2 tag would exceed the maximum supported size');
      error.code = 'EID3V2SIZE';
      throw error;
    }
  }

  const removeV1 = Boolean(payload.id3v1 && payload.id3v1.remove);
  const v1Input = payload.id3v1 && typeof payload.id3v1 === 'object' ? payload.id3v1 : {};
  let id3v1Buf = Buffer.alloc(0);
  let id3v1Skipped = false;
  if (!removeV1) {
    const shouldWriteV1 = Boolean(v1Input.write) || hasAnyV1Content(v1Input);
    if (shouldWriteV1) {
      if (canEncodeId3v1Losslessly(v1Input)) {
        id3v1Buf = encodeId3v1Footer(v1Input);
      } else {
        // ID3v1 is Latin-1 only. Never write a mangled footer; keep an
        // existing footer byte for byte so the file stays consistent.
        id3v1Skipped = true;
        if (oldV1.present) id3v1Buf = Buffer.from(tail);
      }
    } else if (oldV1.present) {
      // No ID3v1 fields were sent: keep the existing footer byte for byte
      // instead of encoding a blank TAG block over it.
      id3v1Buf = Buffer.from(tail);
    }
  }

  const totalLength = id3v2Buf.length + audioLength + id3v1Buf.length;
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmpPath = path.join(dir, `.${base}.cvtag.${process.pid}.${Date.now()}.tmp`);

  try {
    await writeTaggedTempFile(tmpPath, filePath, audioStart, audioLength, id3v2Buf, id3v1Buf, totalLength);
    try {
      await renameWithRetry(tmpPath, filePath, 8, options._rename);
    } catch (renameErr) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(renameErr.code)) throw renameErr;
      const st = await fs.promises.stat(filePath).catch(() => null);
      if (st && (st.mode & 0o200) === 0) {
        const readOnlyErr = new Error('Target MP3 file is read-only');
        readOnlyErr.code = 'EACCES';
        throw readOnlyErr;
      }
      // On Windows external drives or AV scans, MoveFileExW can reject rename
      // with EPERM even on writable files; fall back to non-truncating r+ write.
      // That path is not atomic, so keep a copy until the write completes and
      // restore it if the write leaves the file half-updated.
      const backupPath = `${filePath}.cvbak`;
      await fs.promises.copyFile(filePath, backupPath);
      try {
        await writeFileInPlace(tmpPath, filePath, totalLength);
      } catch (inPlaceError) {
        try {
          await fs.promises.copyFile(backupPath, filePath);
          await unlinkQuietly(backupPath);
        } catch (_) { /* keep the backup for manual recovery */ }
        throw inPlaceError;
      }
      await unlinkQuietly(backupPath);
      await unlinkQuietly(tmpPath);
    }
  } catch (error) {
    await unlinkQuietly(tmpPath);
    throw error;
  }

  const fresh = await readMp3Tags(filePath);
  return {
    ok: true,
    size: fresh.size,
    modified: fresh.modified,
    headerOffsetChanged: id3v2Buf.length !== audioStart,
    fileSizeChanged: totalLength !== fileSize,
    id3v1Skipped,
    tags: fresh
  };
}

// Two saves of the same file (two tabs, or a cover save racing a tag save)
// must not read-modify-write the same original and silently drop one edit.
const mp3WriteQueues = new Map();

function queueMp3Write(filePath, task) {
  const resolved = path.resolve(filePath);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const previous = mp3WriteQueues.get(key) || Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  mp3WriteQueues.set(key, run);
  const cleanup = () => { if (mp3WriteQueues.get(key) === run) mp3WriteQueues.delete(key); };
  run.then(cleanup, cleanup);
  return run;
}

function writeMp3Tags(filePath, payload = {}, options = {}) {
  return queueMp3Write(filePath, () => writeMp3TagsNow(filePath, payload, options));
}

module.exports = {
  ID3V1_GENRES,
  MOOD_PRESETS,
  MAX_COVER_BYTES,
  parseId3v1,
  parseId3v2,
  readMp3Tags,
  writeMp3Tags,
  parseFilenameToTags
};
