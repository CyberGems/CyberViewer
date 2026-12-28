'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const {
  ID3V1_GENRES,
  MOOD_PRESETS,
  parseId3v1,
  parseId3v2,
  readMp3Tags,
  writeMp3Tags,
  parseFilenameToTags
} = require('../lib/mp3-tags');
const {
  analyzeTrackGain,
  analyzeBpm,
  estimateBpmFromPcm
} = require('../lib/mp3-analysis');

const root = path.join(__dirname, '..');
const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-mp3-tags-'));
  tempDirs.push(dir);
  return dir;
}

function fakeMpegPayload(size = 4096) {
  const buf = Buffer.alloc(size, 0xaa);
  // Write a few valid MPEG-1 Layer III frame sync headers
  for (let i = 0; i + 4 <= size; i += 417) {
    buf[i] = 0xff;
    buf[i + 1] = 0xfb;
    buf[i + 2] = 0x90;
    buf[i + 3] = 0x00;
  }
  return buf;
}

function synchsafe32(n) {
  return Buffer.from([
    (n >>> 21) & 0x7f,
    (n >>> 14) & 0x7f,
    (n >>> 7) & 0x7f,
    n & 0x7f
  ]);
}

function makeV1Footer({ title = '', artist = '', album = '', year = '', comment = '', track = '', genreIndex = 255 } = {}) {
  const buf = Buffer.alloc(128, 0);
  buf.write('TAG', 0, 3, 'latin1');
  const write = (text, offset, len) => {
    Buffer.from(String(text || ''), 'latin1').copy(buf, offset, 0, len);
  };
  write(title, 3, 30);
  write(artist, 33, 30);
  write(album, 63, 30);
  write(String(year).slice(0, 4), 93, 4);
  const trackNum = /^\d+$/.test(String(track)) ? Number(track) : 0;
  if (trackNum >= 1 && trackNum <= 255) {
    write(comment, 97, 28);
    buf[125] = 0;
    buf[126] = trackNum;
  } else {
    write(comment, 97, 30);
  }
  buf[127] = genreIndex;
  return buf;
}

function makeV24Frame(frameId, payload) {
  const header = Buffer.alloc(10);
  header.write(frameId, 0, 4, 'latin1');
  synchsafe32(payload.length).copy(header, 4);
  return Buffer.concat([header, payload]);
}

after(() => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
});

describe('mp3-tags engine', () => {
  it('ships the canonical 192 ID3v1 genres and mood presets', () => {
    assert.equal(ID3V1_GENRES.length, 192);
    assert.equal(ID3V1_GENRES[0], 'Blues');
    assert.equal(ID3V1_GENRES[17], 'Rock');
    assert.equal(ID3V1_GENRES[191], 'Psybient');
    assert.ok(MOOD_PRESETS.length >= 10);
  });

  it('parses track, artist, and title from common MP3 filenames', () => {
    assert.deepEqual(
      parseFilenameToTags('C:\\Music\\07 - Daft Punk - Around The World.mp3'),
      { track: '7', artist: 'Daft Punk', title: 'Around The World' }
    );
    assert.deepEqual(
      parseFilenameToTags('The Sponges - Gotta Move On (Sgt Slicks Melbourne ReCut).mp3'),
      { track: '', artist: 'The Sponges', title: 'Gotta Move On (Sgt Slicks Melbourne ReCut)' }
    );
    assert.deepEqual(
      parseFilenameToTags('Ambient Track.mp3'),
      { track: '', artist: '', title: 'Ambient Track' }
    );
  });

  it('reads, writes, enforces limits, and removes ID3v1.1 tags while preserving audio bytes', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'v1.mp3');
    const audio = fakeMpegPayload(2048);
    fs.writeFileSync(mp3, audio);

    const writeRes = await writeMp3Tags(mp3, {
      id3v1: {
        write: true,
        track: '12',
        title: 'A very long song title exceeding 30 characters',
        artist: 'Test Artist',
        album: 'Test Album',
        genre: 'Electronic',
        year: '2026',
        comment: 'Short comment for ID3v1.1'
      },
      id3v2: { remove: true }
    });
    assert.equal(writeRes.ok, true);
    assert.equal(writeRes.tags.id3v1.present, true);
    assert.equal(writeRes.tags.id3v1.version, '1.1');
    assert.equal(writeRes.tags.id3v1.track, '12');
    assert.equal(writeRes.tags.id3v1.title.length, 30);
    assert.equal(writeRes.tags.id3v1.artist, 'Test Artist');
    assert.equal(writeRes.tags.id3v1.album, 'Test Album');
    assert.equal(writeRes.tags.id3v1.genre, 'Electronic');
    assert.equal(writeRes.tags.id3v1.year, '2026');
    assert.equal(writeRes.tags.id3v1.comment, 'Short comment for ID3v1.1');
    assert.equal(writeRes.tags.id3v2.present, false);

    // Verify exact audio bytes before footer
    const disk = fs.readFileSync(mp3);
    assert.equal(disk.length, audio.length + 128);
    assert.ok(disk.subarray(0, audio.length).equals(audio));

    // Remove ID3v1
    const removeRes = await writeMp3Tags(mp3, {
      id3v1: { remove: true },
      id3v2: { remove: true }
    });
    assert.equal(removeRes.tags.id3v1.present, false);
    assert.ok(fs.readFileSync(mp3).equals(audio));
  });

  it('refuses to rewrite an MP3 whose ID3v2 header claims more bytes than the file holds', async () => {
    const dir = makeTempDir();
    const audio = fakeMpegPayload(2048);
    const header = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([3, 0, 0]),
      synchsafe32(200000)
    ]);

    // Truncated download without an ID3v1 footer.
    const plain = path.join(dir, 'truncated.mp3');
    const plainOriginal = Buffer.concat([header, audio]);
    fs.writeFileSync(plain, plainOriginal);
    await assert.rejects(
      () => writeMp3Tags(plain, { id3v2: { title: 'Edited' } }),
      (error) => error.code === 'EAUDIO'
    );
    assert.ok(fs.readFileSync(plain).equals(plainOriginal), 'audio bytes must be untouched');

    // Same truncation with an ID3v1 footer, where the clamp used to empty the audio.
    const withV1 = path.join(dir, 'truncated-v1.mp3');
    const v1 = Buffer.alloc(128, 0);
    v1.write('TAG', 0, 'latin1');
    v1.write('Old Artist', 33, 'latin1');
    const v1Original = Buffer.concat([header, audio, v1]);
    fs.writeFileSync(withV1, v1Original);
    await assert.rejects(
      () => writeMp3Tags(withV1, { id3v2: { title: 'Edited' } }),
      (error) => error.code === 'EAUDIO'
    );
    assert.ok(fs.readFileSync(withV1).equals(v1Original), 'audio bytes must be untouched');
  });

  it('keeps an existing ID3v1 footer when the payload only edits ID3v2', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'keep-v1.mp3');
    const audio = fakeMpegPayload(2048);
    const v1 = Buffer.alloc(128, 0);
    v1.write('TAG', 0, 'latin1');
    v1.write('Keep Artist', 33, 'latin1');
    v1.write('Keep Title', 3, 'latin1');
    fs.writeFileSync(mp3, Buffer.concat([audio, v1]));

    const res = await writeMp3Tags(mp3, { id3v2: { title: 'New Title' } });
    assert.equal(res.ok, true);
    assert.equal(res.tags.id3v2.title, 'New Title');
    assert.equal(res.tags.id3v1.present, true);
    assert.equal(res.tags.id3v1.artist, 'Keep Artist');
    assert.equal(res.tags.id3v1.title, 'Keep Title');
    // The footer bytes are preserved exactly, not re-encoded.
    assert.ok(fs.readFileSync(mp3).subarray(-128).equals(v1));
  });

  it('serializes concurrent saves of the same MP3 so neither edit is lost', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'concurrent.mp3');
    const audio = fakeMpegPayload(2048);
    fs.writeFileSync(mp3, audio);

    const [first, second] = await Promise.all([
      writeMp3Tags(mp3, { id3v1: { remove: true }, id3v2: { title: 'First' } }),
      writeMp3Tags(mp3, { id3v1: { remove: true }, id3v2: { title: 'Second', artist: 'Second Artist' } })
    ]);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);

    const final = await readMp3Tags(mp3);
    assert.equal(final.id3v2.title, 'Second');
    assert.equal(final.id3v2.artist, 'Second Artist');
    const disk = fs.readFileSync(mp3);
    assert.ok(disk.subarray(disk.length - audio.length).equals(audio), 'audio bytes must be intact');
  });

  it('round-trips all AIMP ID3v2.3 fields, Unicode UTF-16, cover art, lyrics, and music-metadata parsing', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'full.mp3');
    const audio = fakeMpegPayload(4096);
    fs.writeFileSync(mp3, audio);

    const pngStub = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de', 'hex');
    const coverDataUrl = `data:image/png;base64,${pngStub.toString('base64')}`;

    const writeRes = await writeMp3Tags(mp3, {
      id3v1: { remove: true },
      id3v2: {
        track: '3',
        trackTotal: '14',
        disk: '1',
        diskTotal: '2',
        title: 'Canción №1 — 東京',
        artist: 'Ártist Name',
        album: 'Álbum Title',
        genre: 'Synthpop',
        year: '2025',
        comment: 'Line 1\nLine 2 with UTF-16: ñ',
        url: 'https://cybergems.org',
        albumArtist: 'Various Artists',
        copyright: '© 2025 CyberGems',
        publisher: 'Cyber Records',
        composer: 'Composer Name',
        conductor: 'Conductor Name',
        encodedBy: 'LAME 3.100',
        mood: 'Energetic',
        catalog: 'CG-042',
        isrc: 'USRC17607839',
        userRating: '4',
        key: 'Am',
        trackGain: '-4.25 dB',
        bpm: '128',
        albumGain: '-3.80 dB',
        compilation: true,
        lyrics: 'First verse\nSecond verse'
      },
      coverAction: 'replace',
      coverData: coverDataUrl
    });

    assert.equal(writeRes.ok, true);
    const v2 = writeRes.tags.id3v2;
    assert.equal(v2.present, true);
    assert.equal(v2.version, '2.3.0');
    assert.equal(v2.track, '3');
    assert.equal(v2.trackTotal, '14');
    assert.equal(v2.disk, '1');
    assert.equal(v2.diskTotal, '2');
    assert.equal(v2.title, 'Canción №1 — 東京');
    assert.equal(v2.artist, 'Ártist Name');
    assert.equal(v2.album, 'Álbum Title');
    assert.equal(v2.genre, 'Synthpop');
    assert.equal(v2.year, '2025');
    assert.equal(v2.comment, 'Line 1\nLine 2 with UTF-16: ñ');
    assert.equal(v2.url, 'https://cybergems.org');
    assert.equal(v2.albumArtist, 'Various Artists');
    assert.equal(v2.copyright, '© 2025 CyberGems');
    assert.equal(v2.publisher, 'Cyber Records');
    assert.equal(v2.composer, 'Composer Name');
    assert.equal(v2.conductor, 'Conductor Name');
    assert.equal(v2.encodedBy, 'LAME 3.100');
    assert.equal(v2.mood, 'Energetic');
    assert.equal(v2.catalog, 'CG-042');
    assert.equal(v2.isrc, 'USRC17607839');
    assert.equal(v2.userRating, '4');
    assert.equal(v2.key, 'Am');
    assert.equal(v2.trackGain, '-4.25 dB');
    assert.equal(v2.bpm, '128');
    assert.equal(v2.albumGain, '-3.80 dB');
    assert.equal(v2.compilation, true);
    assert.equal(v2.lyrics, 'First verse\nSecond verse');
    assert.equal(v2.cover?.mime, 'image/png');
    assert.equal(v2.cover?.dataUrl, coverDataUrl);

    // Cross-verify with music-metadata
    const mm = await import('music-metadata');
    const parsed = await mm.parseFile(mp3, { duration: false });
    assert.equal(parsed.common.title, 'Canción №1 — 東京');
    assert.equal(parsed.common.artist, 'Ártist Name');
    assert.equal(parsed.common.album, 'Álbum Title');
    assert.equal(parsed.common.track.no, 3);
    assert.equal(parsed.common.track.of, 14);
    assert.equal(parsed.common.disk.no, 1);
    assert.equal(parsed.common.disk.of, 2);
    assert.equal(parsed.common.bpm, 128);
    assert.equal(parsed.common.compilation, true);
    assert.equal(parsed.common.picture?.[0]?.format, 'image/png');

    // Keep cover on subsequent edit, verify smart padding preserves audio offset
    const keepRes = await writeMp3Tags(mp3, {
      id3v1: { remove: true },
      id3v2: { ...v2, title: 'Updated Title' },
      coverAction: 'keep'
    });
    assert.equal(keepRes.tags.id3v2.title, 'Updated Title');
    assert.equal(keepRes.tags.id3v2.cover?.dataUrl, coverDataUrl);
    assert.equal(keepRes.headerOffsetChanged, false);

    // Remove cover
    const noCoverRes = await writeMp3Tags(mp3, {
      id3v1: { remove: true },
      id3v2: { ...keepRes.tags.id3v2 },
      coverAction: 'remove'
    });
    assert.equal(noCoverRes.tags.id3v2.cover, null);

    // Audio payload remains byte-identical
    const disk = fs.readFileSync(mp3);
    const parsedMeta = parseId3v2(disk);
    assert.ok(disk.subarray(parsedMeta.audioStart).equals(audio));
  });

  it('preserves and selectively deletes unknown ID3v2.4 frames (including iTunes COMM) without overwriting user comment', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'v24.mp3');
    const audio = fakeMpegPayload(1024);

    // Build an ID3v2.4 tag with synchsafe frame sizes
    const buildV24Frame = (id, payload) => {
      const hdr = Buffer.alloc(10);
      hdr.write(id, 0, 4, 'latin1');
      synchsafe32(payload.length).copy(hdr, 4);
      return Buffer.concat([hdr, payload]);
    };

    const tit2 = buildV24Frame('TIT2', Buffer.concat([Buffer.from([3]), Buffer.from('V24 Track', 'utf8')]));
    const itunComm = buildV24Frame('COMM', Buffer.concat([
      Buffer.from([0]), Buffer.from('eng', 'latin1'), Buffer.from('iTunNORM\0'), Buffer.from(' 00001234', 'latin1')
    ]));
    const priv = buildV24Frame('PRIV', Buffer.concat([Buffer.from('com.example\0', 'latin1'), Buffer.from([1, 2, 3, 4])]));
    const body = Buffer.concat([tit2, itunComm, priv]);
    const tagHdr = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([4, 0, 0]), synchsafe32(body.length)]);

    fs.writeFileSync(mp3, Buffer.concat([tagHdr, body, audio]));

    const readRes = await readMp3Tags(mp3);
    assert.equal(readRes.id3v2.title, 'V24 Track');
    assert.equal(readRes.id3v2.comment, '');
    assert.equal(readRes.unknownFields.length, 2);
    assert.deepEqual(readRes.unknownFields.map(f => f.frameId).sort(), ['COMM', 'PRIV']);

    // Save with no unknown deletions -> both unknown frames preserved in valid v2.3 format
    const save1 = await writeMp3Tags(mp3, {
      id3v1: { remove: true },
      id3v2: { ...readRes.id3v2, artist: 'Added Artist' },
      coverAction: 'keep'
    });
    assert.equal(save1.tags.id3v2.artist, 'Added Artist');
    assert.equal(save1.tags.unknownFields.length, 2);

    // Delete only the PRIV frame
    const privId = save1.tags.unknownFields.find(f => f.frameId === 'PRIV').id;
    const save2 = await writeMp3Tags(mp3, {
      id3v1: { remove: true },
      id3v2: { ...save1.tags.id3v2 },
      coverAction: 'keep',
      removeUnknownIds: [privId]
    });
    assert.equal(save2.tags.unknownFields.length, 1);
    assert.equal(save2.tags.unknownFields[0].frameId, 'COMM');
    assert.ok(fs.readFileSync(mp3).subarray(parseId3v2(fs.readFileSync(mp3)).audioStart).equals(audio));
  });

  it('reads legacy ID3v2.2 frames and maps them cleanly', () => {
    const tt2Payload = Buffer.concat([Buffer.from([0]), Buffer.from('Old Title', 'latin1')]);
    const frameHdr = Buffer.from([
      0x54, 0x54, 0x32, // TT2
      0x00, 0x00, tt2Payload.length
    ]);
    const body = Buffer.concat([frameHdr, tt2Payload]);
    const tagHdr = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([2, 0, 0]), synchsafe32(body.length)]);
    const parsed = parseId3v2(Buffer.concat([tagHdr, body, fakeMpegPayload(512)]));
    assert.equal(parsed.present, true);
    assert.equal(parsed.data.version, '2.2.0');
    assert.equal(parsed.data.title, 'Old Title');

    const emptyV1 = parseId3v1(Buffer.alloc(200));
    assert.equal(emptyV1.present, false);
  });

  it('reads and stream-writes large MP3s without loading the full file through readFile', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'large.mp3');
    const audio = fakeMpegPayload(5 * 1024 * 1024);
    const originalFooter = makeV1Footer({ title: 'Original Big', artist: 'Big Artist', genreIndex: 17 });
    fs.writeFileSync(mp3, Buffer.concat([audio, originalFooter]));
    assert.ok(fs.statSync(mp3).size > 4 * 1024 * 1024);

    const originalReadFile = fs.promises.readFile;
    let fullReads = 0;
    fs.promises.readFile = async () => {
      fullReads++;
      throw new Error('full-file read is not allowed');
    };
    try {
      const readRes = await readMp3Tags(mp3);
      assert.equal(readRes.ok, true);
      assert.equal(readRes.size, audio.length + 128);
      assert.equal(readRes.id3v2.present, false);
      assert.equal(readRes.id3v1.present, true);
      assert.equal(readRes.id3v1.title, 'Original Big');

      const writeRes = await writeMp3Tags(mp3, {
        id3v1: {
          write: true,
          track: '7',
          title: 'Big Song',
          artist: 'Big Artist',
          album: 'Big Album',
          genre: 'Rock',
          year: '2026',
          comment: 'Streamed footer'
        },
        id3v2: { title: 'Big Song', artist: 'Big Artist' }
      });
      assert.equal(writeRes.ok, true);
      assert.equal(writeRes.id3v1Skipped, false);
      assert.equal(writeRes.tags.id3v2.title, 'Big Song');
      assert.equal(writeRes.tags.id3v1.title, 'Big Song');
      assert.equal(writeRes.tags.id3v1.track, '7');
      assert.equal(writeRes.fileSizeChanged, true);
      assert.equal(fullReads, 0, 'readMp3Tags/writeMp3Tags must not use fs.promises.readFile');
    } finally {
      fs.promises.readFile = originalReadFile;
    }

    const disk = fs.readFileSync(mp3);
    const audioStart = parseId3v2(disk).audioStart;
    assert.ok(disk.subarray(audioStart, disk.length - 128).equals(audio), 'audio bytes must be preserved');
    assert.equal(fs.readdirSync(dir).filter(name => name.includes('.cvtag.') || name.endsWith('.cvbak')).length, 0);
  });

  it('expands the bounded read for a large ID3v2.4 tag with synchsafe APIC size and preserves cover on save', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'large-apic.mp3');
    const imageData = Buffer.alloc(4 * 1024 * 1024 + 64 * 1024, 0x5a);
    const apicPayload = Buffer.concat([
      Buffer.from([0]),
      Buffer.from('image/jpeg\0', 'latin1'),
      Buffer.from([3]),
      Buffer.from([0]),
      imageData
    ]);
    const frame = makeV24Frame('APIC', apicPayload);
    const body = frame;
    const header = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([4, 0, 0]),
      synchsafe32(body.length)
    ]);
    const tag = Buffer.concat([header, body]);
    assert.ok(tag.length > 4 * 1024 * 1024);
    assert.ok(tag.length < 14 * 1024 * 1024);
    const audio = fakeMpegPayload(64 * 1024);
    fs.writeFileSync(mp3, Buffer.concat([tag, audio]));

    const parsedTag = parseId3v2(tag);
    assert.equal(parsedTag.data.version, '2.4.0');
    assert.equal(parsedTag.audioStart, tag.length);

    const readRes = await readMp3Tags(mp3);
    assert.equal(readRes.id3v2.present, true);
    assert.equal(readRes.id3v2.version, '2.4.0');
    assert.equal(readRes.id3v2.cover?.mime, 'image/jpeg');
    assert.equal(readRes.id3v2.cover?.size, imageData.length);
    assert.equal(readRes.id3v2.cover?.pictureType, 3);
    assert.ok(readRes.id3v2.cover?.dataUrl.startsWith('data:image/jpeg;base64,'));
    assert.equal(readRes.unknownFields.length, 0);

    const writeRes = await writeMp3Tags(mp3, {
      id3v1: { remove: true },
      id3v2: { ...readRes.id3v2, title: 'Big APIC Title', artist: 'APIC Artist' },
      coverAction: 'keep'
    });
    assert.equal(writeRes.ok, true);
    assert.equal(writeRes.tags.id3v2.title, 'Big APIC Title');
    assert.equal(writeRes.tags.id3v2.artist, 'APIC Artist');
    assert.equal(writeRes.tags.id3v2.cover?.mime, 'image/jpeg');
    assert.equal(writeRes.tags.id3v2.cover?.size, imageData.length);

    const disk = fs.readFileSync(mp3);
    assert.ok(disk.subarray(parseId3v2(disk).audioStart).equals(audio), 'audio bytes must be preserved');
    assert.equal(fs.readdirSync(dir).filter(name => name.includes('.cvtag.')).length, 0);
  });

  it('rejects ID3v2 headers whose declared size exceeds the bounded read window and still refuses truncated large files', async () => {
    const dir = makeTempDir();
    const huge = path.join(dir, 'huge-declared.mp3');
    const declaredBodySize = 32 * 1024 * 1024;
    const header = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([3, 0, 0]),
      synchsafe32(declaredBodySize)
    ]);
    const fd = fs.openSync(huge, 'w');
    try {
      fs.writeSync(fd, header);
      fs.ftruncateSync(fd, 5 * 1024 * 1024);
    } finally {
      fs.closeSync(fd);
    }
    await assert.rejects(() => readMp3Tags(huge), error => error.code === 'EID3V2SIZE');
    await assert.rejects(
      () => writeMp3Tags(huge, { id3v2: { title: 'Must Not Write' } }),
      error => error.code === 'EID3V2SIZE'
    );
    assert.equal(fs.statSync(huge).size, 5 * 1024 * 1024);
    const headBytes = Buffer.alloc(10);
    const checkFd = fs.openSync(huge, 'r');
    try {
      fs.readSync(checkFd, headBytes, 0, 10, 0);
    } finally {
      fs.closeSync(checkFd);
    }
    assert.ok(headBytes.equals(header), 'rejected header must remain untouched');
    assert.equal(fs.readdirSync(dir).filter(name => name.includes('.cvtag.') || name.endsWith('.cvbak')).length, 0);

    // A large file whose tag claims more bytes than the file holds still uses EAUDIO.
    const truncated = path.join(dir, 'truncated-large.mp3');
    const truncatedHeader = Buffer.concat([
      Buffer.from('ID3', 'latin1'),
      Buffer.from([3, 0, 0]),
      synchsafe32(6 * 1024 * 1024)
    ]);
    const tfd = fs.openSync(truncated, 'w');
    try {
      fs.writeSync(tfd, truncatedHeader);
      fs.ftruncateSync(tfd, 5 * 1024 * 1024);
    } finally {
      fs.closeSync(tfd);
    }
    const readTruncated = await readMp3Tags(truncated);
    assert.equal(readTruncated.id3v2.present, true);
    assert.equal(readTruncated.id3v2.title, '');
    await assert.rejects(
      () => writeMp3Tags(truncated, { id3v2: { title: 'Must Not Write' } }),
      error => error.code === 'EAUDIO'
    );
    assert.equal(fs.statSync(truncated).size, 5 * 1024 * 1024);
    assert.equal(fs.readdirSync(dir).filter(name => name.includes('.cvtag.') || name.endsWith('.cvbak')).length, 0);
  });

  it('handles small files with only ID3v1, no tags, or fewer than 128 bytes', async () => {
    const dir = makeTempDir();
    const audio = fakeMpegPayload(512);
    const footer = makeV1Footer({ title: 'Only V1', artist: 'V1 Artist', genreIndex: 17 });

    const onlyV1 = path.join(dir, 'only-v1.mp3');
    fs.writeFileSync(onlyV1, Buffer.concat([audio, footer]));
    const readV1 = await readMp3Tags(onlyV1);
    assert.equal(readV1.ok, true);
    assert.equal(readV1.id3v1.present, true);
    assert.equal(readV1.id3v1.title, 'Only V1');
    assert.equal(readV1.id3v1.genre, 'Rock');
    assert.equal(readV1.id3v2.present, false);
    assert.deepEqual(readV1.unknownFields, []);

    const plain = path.join(dir, 'plain.mp3');
    fs.writeFileSync(plain, audio);
    const readPlain = await readMp3Tags(plain);
    assert.equal(readPlain.id3v1.present, false);
    assert.equal(readPlain.id3v2.present, false);
    assert.equal(readPlain.size, audio.length);

    const tiny = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x11, 0x22, 0x33]);
    const tinyPath = path.join(dir, 'tiny.mp3');
    fs.writeFileSync(tinyPath, tiny);
    const readTiny = await readMp3Tags(tinyPath);
    assert.equal(readTiny.size, tiny.length);
    assert.equal(readTiny.id3v1.present, false);
    assert.equal(readTiny.id3v2.present, false);
    const tinyWrite = await writeMp3Tags(tinyPath, {
      id3v1: { remove: true },
      id3v2: { title: 'Tiny' }
    });
    assert.equal(tinyWrite.ok, true);
    assert.equal(tinyWrite.tags.id3v2.title, 'Tiny');
    const tinyDisk = fs.readFileSync(tinyPath);
    assert.ok(tinyDisk.subarray(parseId3v2(tinyDisk).audioStart).equals(tiny));
  });

  it('writes Latin-1 ID3v1 fields losslessly and skips lossy ID3v1 instead of writing mangled bytes', async () => {
    const dir = makeTempDir();
    const audio = fakeMpegPayload(1024);

    const mp3 = path.join(dir, 'latin1.mp3');
    fs.writeFileSync(mp3, audio);
    const res = await writeMp3Tags(mp3, {
      id3v2: { remove: true },
      id3v1: {
        write: true,
        track: '4',
        title: 'Café del Mar',
        artist: 'Beyoncé',
        album: 'Álbum',
        genre: 'Electronic',
        year: '2025',
        comment: 'Canción'
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.id3v1Skipped, false);
    assert.equal(res.tags.id3v1.present, true);
    assert.equal(res.tags.id3v1.version, '1.1');
    assert.equal(res.tags.id3v1.title, 'Café del Mar');
    assert.equal(res.tags.id3v1.artist, 'Beyoncé');
    assert.equal(res.tags.id3v1.album, 'Álbum');
    assert.equal(res.tags.id3v1.comment, 'Canción');
    assert.equal(res.tags.id3v1.track, '4');
    assert.equal(res.tags.id3v1.genre, 'Electronic');
    const footer = fs.readFileSync(mp3).subarray(-128);
    assert.equal(footer.subarray(0, 3).toString('latin1'), 'TAG');
    assert.equal(footer.subarray(3, 33).toString('latin1').replace(/\0.*$/s, '').trimEnd(), 'Café del Mar');
    assert.equal(footer[6], 0xe9, 'é must be the Latin-1 byte 0xE9');

    const nonLatin = '東京 №1 — Café';
    for (const field of ['title', 'artist', 'album', 'year', 'comment']) {
      const casePath = path.join(dir, `skip-${field}.mp3`);
      fs.writeFileSync(casePath, audio);
      const v1 = {
        write: true,
        title: 'Latin Title',
        artist: 'Latin Artist',
        album: 'Latin Album',
        year: '2025',
        comment: 'Latin Comment'
      };
      v1[field] = nonLatin;
      const skipRes = await writeMp3Tags(casePath, {
        id3v1: v1,
        id3v2: { title: `V2 ${field}` }
      });
      assert.equal(skipRes.ok, true, `${field}: save must still succeed`);
      assert.equal(skipRes.id3v1Skipped, true, `${field}: ID3v1 must be skipped`);
      assert.equal(skipRes.tags.id3v1.present, false, `${field}: no ID3v1 footer may be written`);
      assert.equal(skipRes.tags.id3v2.title, `V2 ${field}`);
      const disk = fs.readFileSync(casePath);
      assert.equal(parseId3v1(disk).present, false);
      assert.ok(disk.subarray(parseId3v2(disk).audioStart).equals(audio), `${field}: audio must be intact`);
      const readBack = await readMp3Tags(casePath);
      assert.equal(readBack.id3v1.present, false);
      assert.equal(readBack.id3v2.title, `V2 ${field}`);
    }

    // When a lossy ID3v1 update is skipped, keep an existing footer byte-for-byte.
    const oldFooter = makeV1Footer({ title: 'Old Latin', artist: 'Old Artist', genreIndex: 13 });
    const preserve = path.join(dir, 'preserve-v1.mp3');
    fs.writeFileSync(preserve, Buffer.concat([audio, oldFooter]));
    const preserveRes = await writeMp3Tags(preserve, {
      id3v1: { write: true, title: 'Old Latin', artist: 'New 東京', album: '' },
      id3v2: { title: 'Updated V2' }
    });
    assert.equal(preserveRes.ok, true);
    assert.equal(preserveRes.id3v1Skipped, true);
    assert.equal(preserveRes.tags.id3v2.title, 'Updated V2');
    assert.equal(preserveRes.tags.id3v1.present, true);
    assert.equal(preserveRes.tags.id3v1.title, 'Old Latin');
    assert.equal(preserveRes.tags.id3v1.artist, 'Old Artist');
    const preserveDisk = fs.readFileSync(preserve);
    assert.ok(preserveDisk.subarray(preserveDisk.length - 128).equals(oldFooter), 'existing footer must be preserved byte-for-byte');

    // Explicit removal still works even when the supplied fields are lossy.
    const removeRes = await writeMp3Tags(preserve, {
      id3v1: { remove: true, title: nonLatin },
      id3v2: { remove: true }
    });
    assert.equal(removeRes.ok, true);
    assert.equal(removeRes.id3v1Skipped, false);
    assert.equal(removeRes.tags.id3v1.present, false);
    assert.ok(fs.readFileSync(preserve).equals(audio));
  });
});

describe('mp3-analysis', () => {
  it('estimates 120 BPM accurately from a synthetic click track PCM buffer', () => {
    const sampleRate = 8000;
    const seconds = 12;
    const samples = new Float32Array(sampleRate * seconds);
    const beatSamples = Math.round((60 / 120) * sampleRate); // 4000 samples per beat
    for (let pos = 0; pos < samples.length; pos += beatSamples) {
      for (let i = 0; i < 160 && pos + i < samples.length; i++) {
        samples[pos + i] = Math.sin(2 * Math.PI * 1000 * (i / sampleRate)) * Math.exp(-i / 35);
      }
    }
    const bpm = estimateBpmFromPcm(samples, sampleRate);
    assert.ok(bpm !== null && Math.abs(bpm - 120) <= 1, `Expected ~120 BPM, got ${bpm}`);
  });

  it('analyzes Track Gain and BPM on a real MP3 via ffmpeg-static', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'beat.mp3');
    const ffmpeg = require('ffmpeg-static').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    execFileSync(ffmpeg, [
      '-y', '-nostdin', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-af', 'tremolo=f=2:d=0.9',
      '-c:a', 'libmp3lame', '-b:a', '128k', mp3
    ], { windowsHide: true });

    const gainRes = await analyzeTrackGain(mp3);
    assert.equal(gainRes.ok, true, gainRes.error);
    assert.match(gainRes.trackGain, /^[+-]?\d+\.\d{2} dB$/);

    const bpmRes = await analyzeBpm(mp3);
    assert.equal(bpmRes.ok, true, bpmRes.error);
    assert.match(bpmRes.bpm, /^\d+$/);
  });
});

describe('MP3 tag editor UI wiring and conventions', () => {
  const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'css/app.css'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');

  it('wires all tag editor tabs, fields, and footer controls in CyberViewer.html', () => {
    for (const id of [
      'props-mp3-tabs', 'props-tab-basic', 'props-tab-lyrics', 'props-tab-id3v1', 'props-tab-id3v2',
      'props-panel-basic', 'props-panel-lyrics', 'props-panel-tags', 'props-unknown-drawer',
      'props-cover-actions', 'props-cover-change-btn', 'props-cover-paste-btn', 'props-cover-save-btn', 'props-cover-remove-btn',
      'props-cover-drop-overlay', 'props-copy-name', 'props-copy-path',
      'props-tag-save-btn', 'props-close-btn',
      'tag-track', 'tag-track-total', 'tag-disk', 'tag-disk-total',
      'tag-title', 'tag-artist', 'tag-album', 'tag-genre', 'tag-year', 'tag-comment',
      'tag-url', 'tag-album-artist', 'tag-unknown-btn',
      'tag-copyright', 'tag-publisher', 'tag-composer', 'tag-conductor', 'tag-encoded-by',
      'tag-mood', 'tag-catalog', 'tag-isrc', 'tag-rating', 'tag-key',
      'tag-track-gain', 'tag-bpm', 'tag-album-gain', 'tag-compilation',
      'tag-remove-checkbox', 'tag-copy-btn', 'tag-case-btn', 'tag-lyrics'
    ]) {
      assert.ok(html.includes(`id="${id}"`), `Missing #${id} in CyberViewer.html`);
    }
    // Preserve #props-close-btn contract expected by existing tests
    const closeMatch = html.match(/<button[^>]*id="props-close-btn"[^>]*>/);
    assert.ok(closeMatch);
    assert.doesNotMatch(closeMatch[0], /\b(?:title|data-tooltip)=/);
    // Path row appears directly after Name row
    assert.match(html, /class="props-row props-name-row"[\s\S]*?<\/div>\s*<div class="props-row props-path-row">/);
    // Audio subtitle (#audio-tags) is a clickable button wired to Properties tooltip + P hint
    const audioTagsMatch = html.match(/<button\b[^>]*id="audio-tags"[^>]*>/);
    assert.ok(audioTagsMatch, 'Expected #audio-tags to be a <button> in CyberViewer.html');
    assert.match(audioTagsMatch[0], /type="button"/);
    assert.match(audioTagsMatch[0], /data-i18n-tooltip="audio_props_hint"/);
    assert.match(audioTagsMatch[0], /data-tooltip-kbd="P"/);
  });

  it('uses CSS theme tokens only in the MP3 tag editor section and preserves .props-path-val', () => {
    const start = css.indexOf('/* ── MP3 TAG EDITOR');
    const end = css.indexOf('/* ── CONFIG GROUPS ── */');
    assert.ok(start > 0 && end > start);
    const block = css.slice(start, end);
    assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/);
    assert.match(css, /html\[data-theme='light'\] \.tag-checkbox:checked/);
    assert.match(css, /html\[data-theme='light'\] #props-preview-stage\.is-cover-drag-over/);
  });

  it('exposes MP3 tag IPC channels in preload.js and main.js', () => {
    for (const ch of [
      'mp3-tags:read', 'mp3-tags:write', 'mp3-tags:pick-cover',
      'mp3-tags:prepare-cover', 'mp3-tags:save-cover',
      'mp3-tags:analyze-gain', 'mp3-tags:analyze-bpm'
    ]) {
      assert.ok(preload.includes(`'${ch}'`), `Missing ${ch} in preload.js`);
      assert.ok(main.includes(`'${ch}'`), `Missing ${ch} in main.js`);
    }
    // Cover paste shortcut and modal drag-drop isolation
    assert.match(app, /CVMp3TagEditor\?\.isBasicTab\?\.\(\)/);
    assert.match(app, /CVMp3TagEditor\.pasteCover\(\)/);
    assert.match(app, /if \(\$?\('modal-properties'\)\?\.classList\.contains\('active'\) && window\.CVMp3TagEditor\?\.isActive\(\)\)/);
    // Text inputs and textareas inside #modal-properties are covered by editableTextTarget
    assert.match(app, /target\.closest\('textarea, \[contenteditable\]:not\(\[contenteditable="false"\]\)'\)/);
  });

  it('falls back to non-truncating in-place write when rename hits EPERM on writable MP3s and respects read-only', async () => {
    const dir = makeTempDir();
    const mp3 = path.join(dir, 'rename-eperm.mp3');
    const audio = fakeMpegPayload(1024);
    fs.writeFileSync(mp3, audio);

    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const res = await writeMp3Tags(mp3, {
      id3v1: { remove: true },
      id3v2: { title: 'InPlace Title', artist: 'InPlace Artist' },
      coverAction: 'replace',
      coverData: `data:image/png;base64,${pngBytes.toString('base64')}`
    }, {
      _rename: async () => {
        const err = new Error('operation not permitted');
        err.code = 'EPERM';
        throw err;
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.tags.id3v2.title, 'InPlace Title');
    assert.equal(res.tags.id3v2.cover?.mime, 'image/png');
    const diskBuf = fs.readFileSync(mp3);
    assert.ok(diskBuf.subarray(parseId3v2(diskBuf).audioStart).equals(audio));
    assert.equal(fs.readdirSync(dir).filter(name => name.includes('.cvtag.')).length, 0);

    // Read-only MP3 rejects with EACCES and leaves file bytes untouched when rename fails
    fs.chmodSync(mp3, 0o444);
    try {
      await assert.rejects(
        writeMp3Tags(mp3, { id3v1: { remove: true }, id3v2: { title: 'Blocked' }, coverAction: 'keep' }, {
          _rename: async () => {
            const err = new Error('operation not permitted');
            err.code = 'EPERM';
            throw err;
          }
        }),
        err => err.code === 'EACCES'
      );
      const afterReadOnly = await readMp3Tags(mp3);
      assert.equal(afterReadOnly.id3v2.title, 'InPlace Title');
    } finally {
      fs.chmodSync(mp3, 0o666);
    }
  });

  it('bounds error toasts and maps save error codes to localized messages', () => {
    const tagEditorJs = fs.readFileSync(path.join(root, 'js/mp3-tag-editor.js'), 'utf8');
    const videoPlayerJs = fs.readFileSync(path.join(root, 'js/video-player.js'), 'utf8');
    const appCss = fs.readFileSync(path.join(root, 'css/app.css'), 'utf8');
    assert.match(app, /const isError = type === 'error' \|\| type === 'danger';/);
    assert.match(appCss, /max-width:\s*min\(560px,\s*calc\(100vw - 48px\)\)/);
    assert.match(appCss, /overflow-wrap:\s*anywhere;/);
    assert.doesNotMatch(tagEditorJs, /toast\([^;]*'danger'/);
    assert.match(tagEditorJs, /function formatSaveError\(res\)/);
    assert.match(tagEditorJs, /tag_save_error_permission/);
    assert.match(tagEditorJs, /tag_save_error_busy/);
    assert.match(videoPlayerJs, /releaseMediaHandle/);
    assert.match(main, /cancelMediaReads/);
  });

  it('disables Properties close controls while saving MP3 tags', () => {
    const tagEditorJs = fs.readFileSync(path.join(root, 'js/mp3-tag-editor.js'), 'utf8');
    assert.match(tagEditorJs, /isSaving:\s*\(\)\s*=>\s*active\s*&&\s*saving/);
    assert.match(tagEditorJs, /const closeLocked = active && saving;/);
    assert.match(app, /if \(window\.CVMp3TagEditor\?\.isSaving\?\.\(\)\) return;/);
    assert.match(app, /if \(window\.CVMp3TagEditor\.isSaving\?\.\(\)\)\s*\{\s*e\.preventDefault\(\);\s*return;\s*\}/);
    assert.match(css, /#modal-properties #props-close-btn:disabled,\s*#modal-properties \.modal-close-btn:disabled/);
  });

  it('pauses and resumes MP3 playback cleanly through CVVideo recovery pipeline on save', () => {
    const videoPlayerJs = fs.readFileSync(path.join(root, 'js/video-player.js'), 'utf8');
    assert.match(videoPlayerJs, /releaseMediaHandle\(\)[\s\S]*?owner = null;[\s\S]*?element\.load\(\);[\s\S]*?sync\(\);/);
    assert.match(videoPlayerJs, /recovery\.time/);
    assert.match(app, /afterSave:[\s\S]*?CVVideo\.load\(savedIm,\s*mediaUrl,\s*\(\)\s*=>\s*\{\},\s*\{\s*play:\s*wasPlaying,\s*time:\s*resumeAt\s*\}\)/);
    assert.doesNotMatch(app, /afterSave:[\s\S]*?videoEl\.play\(/);
  });
});
