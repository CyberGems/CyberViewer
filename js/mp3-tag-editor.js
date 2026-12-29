'use strict';

window.CVMp3TagEditor = (() => {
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

  const SORTED_GENRES = [...ID3V1_GENRES].sort((a, b) => a.localeCompare(b));
  const GENRE_BY_LOWER = new Map(ID3V1_GENRES.map(name => [name.toLowerCase(), name]));

  const MOOD_PRESETS = [
    'Aggressive', 'Ambient', 'Angry', 'Calm', 'Cheerful', 'Chill', 'Dark',
    'Dramatic', 'Dreamy', 'Energetic', 'Epic', 'Happy', 'Melancholic',
    'Mysterious', 'Nostalgic', 'Peaceful', 'Romantic', 'Sad', 'Upbeat', 'Uplifting'
  ];

  const V2_ONLY_INPUT_IDS = [
    'tag-track-total', 'tag-disk', 'tag-disk-total', 'tag-url', 'tag-album-artist',
    'tag-copyright', 'tag-publisher', 'tag-composer', 'tag-conductor', 'tag-encoded-by',
    'tag-mood', 'tag-catalog', 'tag-isrc', 'tag-rating', 'tag-key',
    'tag-track-gain', 'tag-bpm', 'tag-album-gain', 'tag-compilation'
  ];
  const V2_ONLY_BUTTON_IDS = ['tag-url-open-btn', 'tag-mood-btn', 'tag-calc-gain-btn', 'tag-calc-bpm-btn'];

  const MAX_COVER_DROP_BYTES = 16 * 1024 * 1024;
  const COVER_IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|bmp|gif|tiff?)$/i;

  const $ = id => document.getElementById(id);
  const t = (key, values) => window.CVI18n ? window.CVI18n.t(key, values) : key;

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function toast(message, kind = 'info') {
    if (typeof window.showToast === 'function') window.showToast(message, kind);
  }

  let active = false;
  let token = 0;
  let filePath = '';
  let imageRef = null;
  let hooks = null;
  let activeTab = 'basic';
  let unknownOpen = false;
  let saving = false;
  let analyzingGain = false;
  let analyzingBpm = false;
  let initialSnapshot = '';
  let unknownFields = [];
  let draft = createEmptyDraft();
  let openMenu = null;
  let coverDragDepth = 0;

  function createEmptyDraft() {
    return {
      id3v1: {
        present: false, version: '1.1', remove: false, write: false,
        track: '', title: '', artist: '', album: '', genre: '', year: '', comment: ''
      },
      id3v2: {
        present: false, version: '', remove: false,
        track: '', trackTotal: '', disk: '', diskTotal: '',
        title: '', artist: '', album: '', genre: '', year: '', comment: '',
        url: '', albumArtist: '', copyright: '', publisher: '', composer: '',
        conductor: '', encodedBy: '', mood: '', catalog: '', isrc: '',
        userRating: '0', key: '', trackGain: '', bpm: '', albumGain: '', compilation: false
      },
      lyrics: '',
      coverAction: 'keep',
      coverData: null,
      originalCoverUrl: null,
      coverPreviewUrl: null,
      removeUnknownIds: []
    };
  }

  function snapshotString() {
    return JSON.stringify({
      id3v1: draft.id3v1,
      id3v2: draft.id3v2,
      lyrics: draft.lyrics,
      coverAction: draft.coverAction,
      coverData: draft.coverData ? draft.coverData.length : 0,
      removeUnknownIds: [...draft.removeUnknownIds].sort()
    });
  }

  function isDirty() {
    return active && initialSnapshot !== '' && snapshotString() !== initialSnapshot;
  }

  function updateSaveButton() {
    const saveBtn = $('props-tag-save-btn');
    if (saveBtn) {
      saveBtn.hidden = !active;
      saveBtn.disabled = !active || saving || !isDirty();
    }
    const closeLocked = active && saving;
    const closeBtn = $('props-close-btn');
    if (closeBtn) closeBtn.disabled = closeLocked;
    const headerCloseBtn = $('modal-properties')?.querySelector('.modal-close-btn');
    if (headerCloseBtn) headerCloseBtn.disabled = closeLocked;
  }

  function updateTabDots() {
    const dotV1 = $('props-dot-id3v1');
    const dotV2 = $('props-dot-id3v2');
    if (dotV1) dotV1.hidden = !(draft.id3v1.present && !draft.id3v1.remove);
    if (dotV2) dotV2.hidden = !(draft.id3v2.present && !draft.id3v2.remove);
  }

  function updateTagsSummaryRow() {
    const row = $('props-mp3-tags-row');
    const val = $('props-mp3-tags-val');
    if (!row || !val) return;
    if (!active) {
      row.hidden = true;
      val.textContent = '-';
      return;
    }
    const parts = [];
    if (draft.id3v1.present) parts.push(`ID3v${draft.id3v1.version || '1.1'}`);
    if (draft.id3v2.present) parts.push(`ID3v${draft.id3v2.version || '2.3'}`);
    row.hidden = false;
    val.textContent = parts.length ? parts.join(' · ') : t('tag_none');
  }

  function setCoverDragActive(on) {
    const stage = $('props-preview-stage');
    const overlay = $('props-cover-drop-overlay');
    if (stage) stage.classList.toggle('is-cover-drag-over', Boolean(on));
    if (overlay) overlay.hidden = !on;
    if (!on) coverDragDepth = 0;
  }

  function updateCoverUI() {
    const actions = $('props-cover-actions');
    const changeBtn = $('props-cover-change-btn');
    const pasteBtn = $('props-cover-paste-btn');
    const saveBtn = $('props-cover-save-btn');
    const removeBtn = $('props-cover-remove-btn');
    const preview = $('props-preview');
    if (!actions || !preview) return;
    actions.hidden = !active;
    if (!active) {
      setCoverDragActive(false);
      return;
    }

    const hasCover = Boolean(draft.coverPreviewUrl);
    if (changeBtn) changeBtn.disabled = saving || draft.id3v2.remove;
    if (pasteBtn) pasteBtn.disabled = saving || draft.id3v2.remove;
    if (saveBtn) saveBtn.disabled = saving || !hasCover;
    if (removeBtn) removeBtn.disabled = saving || draft.id3v2.remove || !hasCover;

    if ($('modal-properties')?.dataset.previewKind === 'audio') {
      const targetSrc = draft.coverPreviewUrl || 'assets/audio-thumbnail.svg';
      if (preview.getAttribute('src') !== targetSrc) {
        preview.src = targetSrc;
      }
      preview.style.display = '';
    }
  }

  function updateLyricsUI() {
    const el = $('tag-lyrics');
    const notice = $('tag-lyrics-notice');
    const clearBtn = $('tag-lyrics-clear-btn');
    if (el) {
      el.value = draft.lyrics;
      el.disabled = saving || draft.id3v2.remove;
    }
    if (notice) notice.hidden = !draft.id3v2.remove;
    if (clearBtn) clearBtn.disabled = saving || draft.id3v2.remove || !draft.lyrics;
  }

  function updateUnknownUI() {
    const row = $('tag-unknown-row');
    const badge = $('tag-unknown-count');
    const btn = $('tag-unknown-btn');
    if (row) row.hidden = activeTab !== 'id3v2';
    const remaining = unknownFields.filter(f => !draft.removeUnknownIds.includes(f.id)).length;
    if (badge) {
      badge.textContent = String(remaining);
      badge.hidden = unknownFields.length === 0;
    }
    if (btn) btn.disabled = saving || draft.id3v2.remove;
    if (unknownOpen) renderUnknownList();
  }

  function formatSizeBytes(bytes) {
    if (!Number.isFinite(bytes)) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  function renderUnknownList() {
    const list = $('tag-unknown-list');
    const empty = $('tag-unknown-empty');
    if (!list || !empty) return;
    list.innerHTML = '';
    empty.hidden = unknownFields.length > 0;
    for (const field of unknownFields) {
      const marked = draft.removeUnknownIds.includes(field.id);
      const item = document.createElement('div');
      item.className = 'tag-unknown-item' + (marked ? ' is-marked-remove' : '');

      const meta = document.createElement('div');
      meta.className = 'tag-unknown-meta';
      const head = document.createElement('div');
      head.className = 'tag-unknown-head';

      const idSpan = document.createElement('span');
      idSpan.className = 'tag-unknown-id';
      idSpan.textContent = field.frameId;

      const labelSpan = document.createElement('span');
      labelSpan.className = 'tag-unknown-label';
      labelSpan.textContent = field.label;

      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'tag-unknown-size';
      sizeSpan.textContent = formatSizeBytes(field.size);

      head.append(idSpan, labelSpan, sizeSpan);
      meta.appendChild(head);

      const previewSpan = document.createElement('div');
      previewSpan.className = 'tag-unknown-preview';
      previewSpan.textContent = field.isBinary ? t('tag_unknown_binary') : (field.preview || '-');
      meta.appendChild(previewSpan);

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'top-btn tag-mini-btn';
      actionBtn.textContent = marked ? t('tag_unknown_restore') : t('tag_unknown_remove');
      actionBtn.addEventListener('click', () => {
        const idx = draft.removeUnknownIds.indexOf(field.id);
        if (idx >= 0) draft.removeUnknownIds.splice(idx, 1);
        else draft.removeUnknownIds.push(field.id);
        draft.removeUnknownIds.sort();
        updateUnknownUI();
        updateSaveButton();
      });

      item.append(meta, actionBtn);
      list.appendChild(item);
    }
  }

  function updateInlineActionButtons() {
    const urlBtn = $('tag-url-open-btn');
    if (urlBtn) {
      const urlVal = ($('tag-url')?.value || '').trim();
      const valid = /^https?:\/\/\S+/i.test(urlVal);
      urlBtn.disabled = activeTab !== 'id3v2' || draft.id3v2.remove || !valid || saving;
    }
    const gainBtn = $('tag-calc-gain-btn');
    if (gainBtn) {
      gainBtn.disabled = activeTab !== 'id3v2' || draft.id3v2.remove || analyzingGain || saving;
      gainBtn.classList.toggle('is-busy', analyzingGain);
    }
    const bpmBtn = $('tag-calc-bpm-btn');
    if (bpmBtn) {
      bpmBtn.disabled = activeTab !== 'id3v2' || draft.id3v2.remove || analyzingBpm || saving;
      bpmBtn.classList.toggle('is-busy', analyzingBpm);
    }
  }

  function applyFieldConstraints() {
    const isV1 = activeTab === 'id3v1';
    const isRemoved = isV1 ? draft.id3v1.remove : draft.id3v2.remove;
    const lockAll = saving || isRemoved;

    const trackEl = $('tag-track');
    const titleEl = $('tag-title');
    const artistEl = $('tag-artist');
    const albumEl = $('tag-album');
    const genreEl = $('tag-genre');
    const genreBtn = $('tag-genre-btn');
    const yearEl = $('tag-year');
    const commentEl = $('tag-comment');

    if (isV1) {
      if (trackEl) { trackEl.maxLength = 3; trackEl.disabled = lockAll; }
      if (titleEl) { titleEl.maxLength = 30; titleEl.disabled = lockAll; }
      if (artistEl) { artistEl.maxLength = 30; artistEl.disabled = lockAll; }
      if (albumEl) { albumEl.maxLength = 30; albumEl.disabled = lockAll; }
      if (genreEl) { genreEl.readOnly = true; genreEl.disabled = lockAll; }
      if (genreBtn) genreBtn.disabled = lockAll;
      if (yearEl) { yearEl.maxLength = 4; yearEl.disabled = lockAll; }
      if (commentEl) {
        const hasTrack = /^\d+$/.test((trackEl?.value || '').trim()) && Number(trackEl.value.trim()) > 0;
        commentEl.maxLength = hasTrack ? 28 : 30;
        commentEl.disabled = lockAll;
      }
      for (const id of V2_ONLY_INPUT_IDS) {
        const el = $(id);
        if (el) el.disabled = true;
      }
      for (const id of V2_ONLY_BUTTON_IDS) {
        const el = $(id);
        if (el) el.disabled = true;
      }
    } else {
      if (trackEl) { trackEl.maxLength = 6; trackEl.disabled = lockAll; }
      if (titleEl) { titleEl.maxLength = 1024; titleEl.disabled = lockAll; }
      if (artistEl) { artistEl.maxLength = 1024; artistEl.disabled = lockAll; }
      if (albumEl) { albumEl.maxLength = 1024; albumEl.disabled = lockAll; }
      if (genreEl) { genreEl.readOnly = false; genreEl.maxLength = 512; genreEl.disabled = lockAll; }
      if (genreBtn) genreBtn.disabled = lockAll;
      if (yearEl) { yearEl.maxLength = 16; yearEl.disabled = lockAll; }
      if (commentEl) { commentEl.maxLength = 16384; commentEl.disabled = lockAll; }
      for (const id of V2_ONLY_INPUT_IDS) {
        const el = $(id);
        if (el) el.disabled = lockAll;
      }
      for (const id of V2_ONLY_BUTTON_IDS) {
        const el = $(id);
        if (el) el.disabled = lockAll;
      }
    }

    const removeBox = $('tag-remove-checkbox');
    if (removeBox) removeBox.disabled = saving;
    const copyBtn = $('tag-copy-btn');
    if (copyBtn) copyBtn.disabled = lockAll;
    const caseBtn = $('tag-case-btn');
    if (caseBtn) caseBtn.disabled = lockAll;

    updateInlineActionButtons();
    updateUnknownUI();
  }

  function populateTagForm() {
    const isV1 = activeTab === 'id3v1';
    const src = isV1 ? draft.id3v1 : draft.id3v2;

    $('tag-track').value = src.track || '';
    $('tag-title').value = src.title || '';
    $('tag-artist').value = src.artist || '';
    $('tag-album').value = src.album || '';
    $('tag-genre').value = src.genre || '';
    $('tag-year').value = src.year || '';
    $('tag-comment').value = src.comment || '';
    $('tag-remove-checkbox').checked = Boolean(src.remove);

    if (isV1) {
      $('tag-track-total').value = '';
      $('tag-disk').value = '';
      $('tag-disk-total').value = '';
      $('tag-url').value = '';
      $('tag-album-artist').value = '';
      $('tag-copyright').value = '';
      $('tag-publisher').value = '';
      $('tag-composer').value = '';
      $('tag-conductor').value = '';
      $('tag-encoded-by').value = '';
      $('tag-mood').value = '';
      $('tag-catalog').value = '';
      $('tag-isrc').value = '';
      $('tag-rating').value = '0';
      $('tag-key').value = '';
      $('tag-track-gain').value = '';
      $('tag-bpm').value = '';
      $('tag-album-gain').value = '';
      $('tag-compilation').checked = false;
    } else {
      $('tag-track-total').value = src.trackTotal || '';
      $('tag-disk').value = src.disk || '';
      $('tag-disk-total').value = src.diskTotal || '';
      $('tag-url').value = src.url || '';
      $('tag-album-artist').value = src.albumArtist || '';
      $('tag-copyright').value = src.copyright || '';
      $('tag-publisher').value = src.publisher || '';
      $('tag-composer').value = src.composer || '';
      $('tag-conductor').value = src.conductor || '';
      $('tag-encoded-by').value = src.encodedBy || '';
      $('tag-mood').value = src.mood || '';
      $('tag-catalog').value = src.catalog || '';
      $('tag-isrc').value = src.isrc || '';
      $('tag-rating').value = src.userRating || '0';
      $('tag-key').value = src.key || '';
      $('tag-track-gain').value = src.trackGain || '';
      $('tag-bpm').value = src.bpm || '';
      $('tag-album-gain').value = src.albumGain || '';
      $('tag-compilation').checked = Boolean(src.compilation);
    }

    applyFieldConstraints();
  }

  function syncFormToDraft() {
    if (!active) return;
    if (activeTab === 'lyrics') {
      draft.lyrics = $('tag-lyrics')?.value ?? '';
      return;
    }
    if (activeTab === 'id3v1') {
      const v1 = draft.id3v1;
      v1.track = $('tag-track').value.replace(/\D+/g, '').slice(0, 3);
      $('tag-track').value = v1.track;
      v1.title = $('tag-title').value.slice(0, 30);
      v1.artist = $('tag-artist').value.slice(0, 30);
      v1.album = $('tag-album').value.slice(0, 30);
      v1.genre = $('tag-genre').value;
      v1.year = $('tag-year').value.slice(0, 4);
      const maxComment = (/^\d+$/.test(v1.track) && Number(v1.track) > 0) ? 28 : 30;
      v1.comment = $('tag-comment').value.slice(0, maxComment);
      if ($('tag-comment').value.length > maxComment) $('tag-comment').value = v1.comment;
      v1.remove = $('tag-remove-checkbox').checked;
      if (!v1.remove && (v1.track || v1.title || v1.artist || v1.album || v1.genre || v1.year || v1.comment)) {
        v1.write = true;
      }
      return;
    }
    if (activeTab === 'id3v2') {
      const v2 = draft.id3v2;
      v2.track = $('tag-track').value;
      v2.trackTotal = $('tag-track-total').value;
      v2.disk = $('tag-disk').value;
      v2.diskTotal = $('tag-disk-total').value;
      v2.title = $('tag-title').value;
      v2.artist = $('tag-artist').value;
      v2.album = $('tag-album').value;
      v2.genre = $('tag-genre').value;
      v2.year = $('tag-year').value;
      v2.comment = $('tag-comment').value;
      v2.url = $('tag-url').value;
      v2.albumArtist = $('tag-album-artist').value;
      v2.copyright = $('tag-copyright').value;
      v2.publisher = $('tag-publisher').value;
      v2.composer = $('tag-composer').value;
      v2.conductor = $('tag-conductor').value;
      v2.encodedBy = $('tag-encoded-by').value;
      v2.mood = $('tag-mood').value;
      v2.catalog = $('tag-catalog').value;
      v2.isrc = $('tag-isrc').value;
      const ratingNum = Math.max(0, Math.min(5, Math.round(Number($('tag-rating').value) || 0)));
      v2.userRating = String(ratingNum);
      v2.key = $('tag-key').value;
      v2.trackGain = $('tag-track-gain').value;
      v2.bpm = $('tag-bpm').value;
      v2.albumGain = $('tag-album-gain').value;
      v2.compilation = $('tag-compilation').checked;
      v2.remove = $('tag-remove-checkbox').checked;
    }
  }

  function closeMenu(restoreFocus = false) {
    if (!openMenu) return;
    const { menu, trigger } = openMenu;
    openMenu = null;
    menu.remove();
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus();
    }
  }

  function positionMenu(anchor, menu) {
    const rect = anchor.getBoundingClientRect();
    menu.style.minWidth = `${Math.max(170, rect.width)}px`;
    const mRect = menu.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const top = below >= mRect.height || below >= above ? rect.bottom + 4 : rect.top - mRect.height - 4;
    const left = Math.max(8, Math.min(window.innerWidth - mRect.width - 8, rect.right - mRect.width));
    menu.style.top = `${Math.max(8, Math.min(window.innerHeight - mRect.height - 8, top))}px`;
    menu.style.left = `${left}px`;
  }

  function highlightMenu(index) {
    if (!openMenu || !openMenu.buttons.length) return;
    const next = Math.max(0, Math.min(openMenu.buttons.length - 1, index));
    openMenu.activeIndex = next;
    openMenu.buttons.forEach((btn, i) => btn.classList.toggle('is-active', i === next));
    openMenu.buttons[next].scrollIntoView({ block: 'nearest' });
  }

  function showMenu({ kind, trigger, anchor, items, selectedValue = '', role = 'menu' }) {
    closeMenu();
    if (!items.length) return;

    const menu = document.createElement('div');
    menu.className = 'tag-dropdown-menu';
    menu.setAttribute('role', role);

    const list = document.createElement('div');
    list.className = 'tag-dropdown-list';
    menu.appendChild(list);

    const buttons = [];
    for (const entry of items) {
      if (entry.separator) {
        const sep = document.createElement('div');
        sep.className = 'tag-dropdown-sep';
        list.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-dropdown-item' + (entry.clear ? ' is-clear' : '');
      btn.setAttribute('role', role === 'listbox' ? 'option' : 'menuitem');
      if (role === 'listbox') {
        btn.setAttribute('aria-selected', String(entry.value === selectedValue));
      }
      btn.textContent = entry.label;
      btn.addEventListener('pointerdown', e => e.preventDefault());
      btn.addEventListener('click', () => {
        closeMenu(true);
        entry.onSelect();
      });
      list.appendChild(btn);
      buttons.push(btn);
    }

    if (!buttons.length) return;
    document.body.appendChild(menu);
    if (trigger) trigger.setAttribute('aria-expanded', 'true');

    const selectedIdx = buttons.findIndex(b => b.getAttribute('aria-selected') === 'true');
    openMenu = { kind, trigger, anchor: anchor || trigger, menu, buttons, activeIndex: selectedIdx >= 0 ? selectedIdx : 0 };
    positionMenu(anchor || trigger, menu);
    highlightMenu(openMenu.activeIndex);
  }

  function openComboDropdown(kind) {
    const isGenre = kind === 'genre';
    const input = $(isGenre ? 'tag-genre' : 'tag-mood');
    const trigger = $(isGenre ? 'tag-genre-btn' : 'tag-mood-btn');
    if (!input || !trigger || trigger.disabled) return;
    if (openMenu && openMenu.kind === kind) {
      closeMenu(true);
      return;
    }

    const baseList = isGenre ? SORTED_GENRES : MOOD_PRESETS;
    const filterText = (activeTab === 'id3v2' ? input.value : '').trim().toLowerCase();
    const filtered = filterText
      ? baseList.filter(item => item.toLowerCase().includes(filterText))
      : baseList;
    const listToShow = filtered.length ? filtered : baseList;

    const items = [];
    if (isGenre && activeTab === 'id3v1') {
      items.push({
        label: t('tag_clear'),
        value: '',
        clear: true,
        onSelect: () => {
          input.value = '';
          syncFormToDraft();
          updateSaveButton();
        }
      });
      items.push({ separator: true });
    }
    for (const val of listToShow) {
      items.push({
        label: val,
        value: val,
        onSelect: () => {
          input.value = val;
          syncFormToDraft();
          updateSaveButton();
        }
      });
    }
    showMenu({
      kind,
      trigger,
      anchor: input.closest('.tag-combo-wrap') || trigger,
      items,
      selectedValue: input.value.trim(),
      role: 'listbox'
    });
  }

  function parseFilename(p) {
    const rawName = String(p || '').split(/[\\/]/).pop() || '';
    const base = rawName.replace(/\.mp3$/i, '').trim();
    if (!base) return { track: '', artist: '', title: '' };
    let work = base;
    let track = '';
    const match = /^(\d{1,3})\s*(?:[-.]|\))\s+(.+)$/.exec(work);
    if (match) {
      track = String(Number(match[1]));
      work = match[2].trim();
    }
    const sepIdx = work.indexOf(' - ');
    if (sepIdx > 0) {
      return {
        track,
        artist: work.slice(0, sepIdx).trim(),
        title: work.slice(sepIdx + 3).trim()
      };
    }
    return { track, artist: '', title: work };
  }

  function copyBetweenTags() {
    syncFormToDraft();
    if (activeTab === 'id3v1') {
      const v1 = draft.id3v1;
      const v2 = draft.id3v2;
      if (v1.track) v2.track = v1.track;
      v2.title = v1.title;
      v2.artist = v1.artist;
      v2.album = v1.album;
      v2.genre = v1.genre;
      v2.year = v1.year;
      v2.comment = v1.comment;
      v2.remove = false;
      toast(t('tag_copied_to_id3v2'), 'success');
    } else if (activeTab === 'id3v2') {
      const v2 = draft.id3v2;
      const v1 = draft.id3v1;
      const trackNum = /^\d+$/.test((v2.track || '').trim()) ? Number(v2.track.trim()) : 0;
      v1.track = trackNum >= 1 && trackNum <= 255 ? String(trackNum) : '';
      v1.title = (v2.title || '').slice(0, 30);
      v1.artist = (v2.artist || '').slice(0, 30);
      v1.album = (v2.album || '').slice(0, 30);
      const matchedGenre = GENRE_BY_LOWER.get((v2.genre || '').trim().toLowerCase()) || '';
      v1.genre = matchedGenre;
      v1.year = (v2.year || '').slice(0, 4);
      v1.comment = (v2.comment || '').slice(0, v1.track ? 28 : 30);
      v1.write = true;
      v1.remove = false;
      toast(t('tag_copied_to_id3v1'), 'success');
    }
    updateTabDots();
    updateLyricsUI();
    updateSaveButton();
  }

  function fillFromFilename() {
    const parsed = parseFilename(filePath);
    if (activeTab === 'id3v1') {
      const trackNum = /^\d+$/.test(parsed.track) ? Number(parsed.track) : 0;
      if (trackNum >= 1 && trackNum <= 255) $('tag-track').value = String(trackNum);
      if (parsed.artist) $('tag-artist').value = parsed.artist.slice(0, 30);
      if (parsed.title) $('tag-title').value = parsed.title.slice(0, 30);
    } else if (activeTab === 'id3v2') {
      if (parsed.track) $('tag-track').value = parsed.track;
      if (parsed.artist) $('tag-artist').value = parsed.artist;
      if (parsed.title) $('tag-title').value = parsed.title;
    }
    syncFormToDraft();
    applyFieldConstraints();
    updateTabDots();
    updateSaveButton();
  }

  function transformCase(mode) {
    const applyTransform = (text) => {
      const s = String(text || '');
      if (!s) return s;
      if (mode === 'upper') return s.toLocaleUpperCase();
      if (mode === 'lower') return s.toLocaleLowerCase();
      if (mode === 'trim') return s.trim().replace(/\s{2,}/g, ' ');
      if (mode === 'sentence') {
        const lower = s.toLocaleLowerCase().trim();
        return lower.charAt(0).toLocaleUpperCase() + lower.slice(1);
      }
      if (mode === 'title') {
        return s.toLocaleLowerCase().replace(/(^|[\s(\[/\-–—])(\S)/g, (_, pre, ch) => pre + ch.toLocaleUpperCase());
      }
      return s;
    };

    const ids = activeTab === 'id3v1'
      ? ['tag-title', 'tag-artist', 'tag-album', 'tag-comment']
      : ['tag-title', 'tag-artist', 'tag-album', 'tag-comment', 'tag-album-artist',
        'tag-copyright', 'tag-publisher', 'tag-composer', 'tag-conductor', 'tag-encoded-by'];
    for (const id of ids) {
      const el = $(id);
      if (el && !el.disabled && el.value) {
        el.value = applyTransform(el.value);
      }
    }
    syncFormToDraft();
    updateSaveButton();
  }

  function openCopyMenu() {
    const trigger = $('tag-copy-btn');
    if (!trigger || trigger.disabled) return;
    if (openMenu && openMenu.kind === 'copy') {
      closeMenu(true);
      return;
    }
    const items = [
      {
        label: activeTab === 'id3v1' ? t('tag_copy_to_id3v2') : t('tag_copy_to_id3v1'),
        onSelect: copyBetweenTags
      },
      {
        label: t('tag_fill_from_filename'),
        onSelect: fillFromFilename
      }
    ];
    showMenu({ kind: 'copy', trigger, items, role: 'menu' });
  }

  function openCaseMenu() {
    const trigger = $('tag-case-btn');
    if (!trigger || trigger.disabled) return;
    if (openMenu && openMenu.kind === 'case') {
      closeMenu(true);
      return;
    }
    const items = [
      { label: t('tag_case_sentence'), onSelect: () => transformCase('sentence') },
      { label: t('tag_case_title'), onSelect: () => transformCase('title') },
      { label: t('tag_case_upper'), onSelect: () => transformCase('upper') },
      { label: t('tag_case_lower'), onSelect: () => transformCase('lower') },
      { separator: true },
      { label: t('tag_case_trim'), onSelect: () => transformCase('trim') }
    ];
    showMenu({ kind: 'case', trigger, items, role: 'menu' });
  }

  function closeUnknownDrawer() {
    if (!unknownOpen) return;
    unknownOpen = false;
    const drawer = $('props-unknown-drawer');
    if (drawer) drawer.hidden = true;
    selectTab(activeTab, true);
  }

  function openUnknownDrawer() {
    if (!active || activeTab !== 'id3v2') return;
    closeMenu();
    syncFormToDraft();
    unknownOpen = true;
    $('props-panel-basic').hidden = true;
    $('props-panel-lyrics').hidden = true;
    $('props-panel-tags').hidden = true;
    $('props-unknown-drawer').hidden = false;
    renderUnknownList();
  }

  function selectTab(nextTab, skipSync = false) {
    if (!active) return;
    closeMenu();
    setCoverDragActive(false);
    if (!skipSync) syncFormToDraft();
    unknownOpen = false;
    const drawer = $('props-unknown-drawer');
    if (drawer) drawer.hidden = true;

    activeTab = nextTab;
    document.querySelectorAll('.props-mp3-tab').forEach(btn => {
      const isSelected = btn.dataset.propsTab === nextTab;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-selected', String(isSelected));
    });

    $('props-panel-basic').hidden = nextTab !== 'basic';
    $('props-panel-lyrics').hidden = nextTab !== 'lyrics';
    $('props-panel-tags').hidden = nextTab !== 'id3v1' && nextTab !== 'id3v2';

    if (nextTab === 'lyrics') {
      updateLyricsUI();
    } else if (nextTab === 'id3v1' || nextTab === 'id3v2') {
      populateTagForm();
    } else {
      updateCoverUI();
    }
    updateSaveButton();
  }

  function hydrateFromTags(result) {
    const v1 = result.id3v1 || {};
    const v2 = result.id3v2 || {};
    draft = createEmptyDraft();
    draft.id3v1 = {
      present: Boolean(v1.present),
      version: v1.version || '1.1',
      remove: false,
      write: Boolean(v1.present),
      track: v1.track || '',
      title: v1.title || '',
      artist: v1.artist || '',
      album: v1.album || '',
      genre: v1.genre || '',
      year: v1.year || '',
      comment: v1.comment || ''
    };
    draft.id3v2 = {
      present: Boolean(v2.present),
      version: v2.version || '',
      remove: false,
      track: v2.track || '',
      trackTotal: v2.trackTotal || '',
      disk: v2.disk || '',
      diskTotal: v2.diskTotal || '',
      title: v2.title || '',
      artist: v2.artist || '',
      album: v2.album || '',
      genre: v2.genre || '',
      year: v2.year || '',
      comment: v2.comment || '',
      url: v2.url || '',
      albumArtist: v2.albumArtist || '',
      copyright: v2.copyright || '',
      publisher: v2.publisher || '',
      composer: v2.composer || '',
      conductor: v2.conductor || '',
      encodedBy: v2.encodedBy || '',
      mood: v2.mood || '',
      catalog: v2.catalog || '',
      isrc: v2.isrc || '',
      userRating: v2.userRating != null ? String(v2.userRating) : '0',
      key: v2.key || '',
      trackGain: v2.trackGain || '',
      bpm: v2.bpm || '',
      albumGain: v2.albumGain || '',
      compilation: Boolean(v2.compilation)
    };
    draft.lyrics = v2.lyrics || '';
    draft.originalCoverUrl = v2.cover?.dataUrl || null;
    draft.coverPreviewUrl = draft.originalCoverUrl;
    unknownFields = Array.isArray(result.unknownFields) ? result.unknownFields : [];
    initialSnapshot = snapshotString();

    updateTabDots();
    updateTagsSummaryRow();
    updateCoverUI();
    updateLyricsUI();
    if (activeTab === 'id3v1' || activeTab === 'id3v2') populateTagForm();
    updateSaveButton();
  }

  async function open(nextPath, nextImage, nextHooks = {}) {
    const myToken = ++token;
    closeMenu();
    unknownOpen = false;
    saving = false;
    analyzingGain = false;
    analyzingBpm = false;
    active = true;
    filePath = nextPath;
    imageRef = nextImage;
    hooks = nextHooks;
    activeTab = 'basic';
    draft = createEmptyDraft();
    unknownFields = [];
    initialSnapshot = '';

    const modal = $('modal-properties');
    if (modal) modal.dataset.mp3Editor = 'true';
    const tabs = $('props-mp3-tabs');
    if (tabs) tabs.hidden = false;
    selectTab('basic', true);
    updateTagsSummaryRow();
    updateCoverUI();
    updateSaveButton();

    try {
      const res = await window.electronAPI.readMp3Tags(nextPath);
      if (myToken !== token || !active || filePath !== nextPath) return;
      if (!res || !res.ok) {
        toast(t('tag_read_error'), 'error');
        return;
      }
      hydrateFromTags(res);
    } catch (_) {
      if (myToken === token && active) toast(t('tag_read_error'), 'error');
    }
  }

  function reset() {
    token++;
    active = false;
    filePath = '';
    imageRef = null;
    hooks = null;
    unknownOpen = false;
    saving = false;
    analyzingGain = false;
    analyzingBpm = false;
    initialSnapshot = '';
    unknownFields = [];
    draft = createEmptyDraft();
    closeMenu();
    setCoverDragActive(false);

    const modal = $('modal-properties');
    if (modal) delete modal.dataset.mp3Editor;
    const tabs = $('props-mp3-tabs');
    if (tabs) tabs.hidden = true;
    const basic = $('props-panel-basic');
    if (basic) basic.hidden = false;
    const lyrics = $('props-panel-lyrics');
    if (lyrics) lyrics.hidden = true;
    const tags = $('props-panel-tags');
    if (tags) tags.hidden = true;
    const drawer = $('props-unknown-drawer');
    if (drawer) drawer.hidden = true;
    const tagsRow = $('props-mp3-tags-row');
    if (tagsRow) tagsRow.hidden = true;
    const coverActions = $('props-cover-actions');
    if (coverActions) coverActions.hidden = true;
    const saveBtn = $('props-tag-save-btn');
    if (saveBtn) { saveBtn.hidden = true; saveBtn.disabled = true; }
    const closeBtn = $('props-close-btn');
    if (closeBtn) closeBtn.disabled = false;
    const headerCloseBtn = modal?.querySelector('.modal-close-btn');
    if (headerCloseBtn) headerCloseBtn.disabled = false;
  }

  function formatSaveError(res) {
    const code = String(res?.errorCode || '').toUpperCase();
    if (code === 'EBUSY') return t('tag_save_error_busy');
    if (code === 'EPERM' || code === 'EACCES' || code === 'EROFS') return t('tag_save_error_permission');
    if (code === 'ENOENT') return t('tag_save_error_not_found');
    if (code === 'ENOSPC') return t('tag_save_error_no_space');
    return t('tag_save_error');
  }

  async function save() {
    if (!active || saving || !isDirty() || !window.electronAPI?.writeMp3Tags) return false;
    syncFormToDraft();
    const myToken = token;
    const targetPath = filePath;
    saving = true;
    updateSaveButton();
    if (activeTab === 'id3v1' || activeTab === 'id3v2') applyFieldConstraints();
    else updateCoverUI();

    let saveCtx = null;
    let saveSucceeded = false;
    let saveRes = null;
    try {
      if (hooks?.beforeSave) {
        saveCtx = await hooks.beforeSave(targetPath, imageRef);
      }
      const payload = {
        id3v1: { ...draft.id3v1 },
        id3v2: { ...draft.id3v2, lyrics: draft.lyrics },
        coverAction: draft.coverAction,
        coverData: draft.coverData,
        removeUnknownIds: [...draft.removeUnknownIds]
      };
      const res = await window.electronAPI.writeMp3Tags(targetPath, payload);
      saveRes = res;
      if (myToken !== token || !active || filePath !== targetPath) return false;
      if (!res || !res.ok) {
        toast(formatSaveError(res), 'error');
        return false;
      }
      saveSucceeded = true;
      if (res.tags) {
        hydrateFromTags(res.tags);
      }
      if (hooks?.onSaved) {
        await hooks.onSaved(res, targetPath, imageRef);
      }
      if (res.id3v1Skipped) toast(t('tag_saved_id3v1_skipped'), 'warning');
      else toast(t('tag_saved'), 'success');
      return true;
    } catch (_) {
      if (myToken === token) toast(t('tag_save_error'), 'error');
      return false;
    } finally {
      if (saveCtx && hooks?.afterSave) {
        await hooks.afterSave(saveCtx, saveSucceeded, saveRes, targetPath, imageRef);
      }
      if (myToken === token) {
        saving = false;
        if (active) {
          if (activeTab === 'id3v1' || activeTab === 'id3v2') applyFieldConstraints();
          else if (activeTab === 'lyrics') updateLyricsUI();
          else updateCoverUI();
          updateSaveButton();
        }
      }
    }
  }

  async function applyPreparedCover(base64, name = '') {
    if (!active || saving || draft.id3v2.remove || !window.electronAPI?.prepareMp3Cover) return false;
    const myToken = token;
    try {
      const res = await window.electronAPI.prepareMp3Cover({ base64, name });
      if (myToken !== token || !active) return false;
      if (!res || !res.ok || !res.dataUrl) {
        toast(t('tag_cover_error'), 'error');
        return false;
      }
      draft.coverAction = 'replace';
      draft.coverData = res.dataUrl;
      draft.coverPreviewUrl = res.dataUrl;
      updateCoverUI();
      updateSaveButton();
      toast(t('tag_cover_updated'), 'success');
      return true;
    } catch (_) {
      if (myToken === token) toast(t('tag_cover_error'), 'error');
      return false;
    }
  }

  async function pasteCover() {
    if (!active || saving || draft.id3v2.remove || !window.electronAPI?.readClipboardImage) return false;
    const myToken = token;
    try {
      const res = await window.electronAPI.readClipboardImage();
      if (myToken !== token || !active) return false;
      if (!res || !res.ok || !res.buffer) {
        toast(t('tag_cover_clipboard_empty'), 'info');
        return false;
      }
      const extName = res.mime === 'image/png' ? 'cover.png' : 'cover.jpg';
      return await applyPreparedCover(res.buffer, extName);
    } catch (_) {
      if (myToken === token) toast(t('tag_cover_error'), 'error');
      return false;
    }
  }

  async function saveCover() {
    if (!active || saving || !draft.coverPreviewUrl || !window.electronAPI?.saveMp3Cover) return false;
    const baseName = (String(filePath || '').split(/[\\/]/).pop() || 'track').replace(/\.mp3$/i, '') || 'track';
    const isPng = draft.coverPreviewUrl.startsWith('data:image/png');
    const defaultName = `${baseName}-cover.${isPng ? 'png' : 'jpg'}`;
    try {
      const res = await window.electronAPI.saveMp3Cover({
        dataUrl: draft.coverPreviewUrl,
        defaultName
      });
      if (!res || res.canceled) return false;
      if (!res.ok) {
        toast(t('tag_cover_error'), 'error');
        return false;
      }
      toast(t('tag_cover_saved'), 'success');
      return true;
    } catch (_) {
      toast(t('tag_cover_error'), 'error');
      return false;
    }
  }

  async function handleCoverDrop(files) {
    if (!active || activeTab !== 'basic' || saving || draft.id3v2.remove || !files?.length) return;
    const file = files[0];
    const looksLikeImage = (file.type && file.type.startsWith('image/')) || COVER_IMAGE_EXT_RE.test(file.name || '');
    if (!looksLikeImage) {
      toast(t('tag_cover_error'), 'error');
      return;
    }
    if (file.size > MAX_COVER_DROP_BYTES) {
      toast(t('tag_cover_error'), 'error');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      await applyPreparedCover(arrayBufferToBase64(buf), file.name || 'cover.jpg');
    } catch (_) {
      toast(t('tag_cover_error'), 'error');
    }
  }

  async function handlePickCover() {
    if (!active || saving || draft.id3v2.remove || !window.electronAPI?.pickMp3Cover) return;
    const myToken = token;
    try {
      const res = await window.electronAPI.pickMp3Cover();
      if (myToken !== token || !active) return;
      if (!res || res.canceled) return;
      if (!res.ok || !res.dataUrl) {
        toast(t('tag_cover_error'), 'error');
        return;
      }
      draft.coverAction = 'replace';
      draft.coverData = res.dataUrl;
      draft.coverPreviewUrl = res.dataUrl;
      updateCoverUI();
      updateSaveButton();
    } catch (_) {
      if (myToken === token) toast(t('tag_cover_error'), 'error');
    }
  }

  function handleRemoveCover() {
    if (!active || saving || draft.id3v2.remove) return;
    draft.coverAction = 'remove';
    draft.coverData = null;
    draft.coverPreviewUrl = null;
    updateCoverUI();
    updateSaveButton();
  }

  async function handleAnalyzeGain() {
    if (!active || activeTab !== 'id3v2' || draft.id3v2.remove || analyzingGain || !window.electronAPI?.analyzeMp3Gain) return;
    const myToken = token;
    const targetPath = filePath;
    analyzingGain = true;
    updateInlineActionButtons();
    try {
      const res = await window.electronAPI.analyzeMp3Gain(targetPath);
      if (myToken !== token || !active || filePath !== targetPath || res?.aborted) return;
      if (!res || !res.ok || !res.trackGain) {
        toast(t('tag_analyze_error'), 'error');
        return;
      }
      draft.id3v2.trackGain = res.trackGain;
      if (activeTab === 'id3v2' && $('tag-track-gain')) {
        $('tag-track-gain').value = res.trackGain;
      }
      updateSaveButton();
    } catch (_) {
      if (myToken === token) toast(t('tag_analyze_error'), 'error');
    } finally {
      if (myToken === token) {
        analyzingGain = false;
        updateInlineActionButtons();
      }
    }
  }

  async function handleAnalyzeBpm() {
    if (!active || activeTab !== 'id3v2' || draft.id3v2.remove || analyzingBpm || !window.electronAPI?.analyzeMp3Bpm) return;
    const myToken = token;
    const targetPath = filePath;
    analyzingBpm = true;
    updateInlineActionButtons();
    try {
      const res = await window.electronAPI.analyzeMp3Bpm(targetPath);
      if (myToken !== token || !active || filePath !== targetPath || res?.aborted) return;
      if (!res || !res.ok || !res.bpm) {
        toast(t('tag_analyze_error'), 'error');
        return;
      }
      draft.id3v2.bpm = res.bpm;
      if (activeTab === 'id3v2' && $('tag-bpm')) {
        $('tag-bpm').value = res.bpm;
      }
      updateSaveButton();
    } catch (_) {
      if (myToken === token) toast(t('tag_analyze_error'), 'error');
    } finally {
      if (myToken === token) {
        analyzingBpm = false;
        updateInlineActionButtons();
      }
    }
  }

  function handleOpenUrl() {
    if (!active || activeTab !== 'id3v2') return;
    const url = ($('tag-url')?.value || '').trim();
    if (!/^https?:\/\/\S+/i.test(url)) return;
    window.electronAPI?.openExternal?.(url);
  }

  function hasOpenOverlay() {
    return Boolean(openMenu) || unknownOpen;
  }

  function closeOverlays() {
    if (openMenu) {
      closeMenu(true);
      return true;
    }
    if (unknownOpen) {
      closeUnknownDrawer();
      return true;
    }
    return false;
  }

  function localize() {
    if (!active) return;
    updateTagsSummaryRow();
    if (unknownOpen) renderUnknownList();
  }

  function bindEvents() {
    const tabs = $('props-mp3-tabs');
    if (tabs) {
      tabs.querySelectorAll('.props-mp3-tab').forEach(btn => {
        btn.addEventListener('click', () => selectTab(btn.dataset.propsTab));
      });
      tabs.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const buttons = [...tabs.querySelectorAll('.props-mp3-tab')];
        const idx = buttons.indexOf(document.activeElement);
        if (idx === -1) return;
        e.preventDefault();
        const next = buttons[(idx + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
        next.focus();
        selectTab(next.dataset.propsTab);
      });
    }

    $('props-tag-save-btn')?.addEventListener('click', () => { void save(); });
    $('props-cover-change-btn')?.addEventListener('click', () => { void handlePickCover(); });
    $('props-cover-paste-btn')?.addEventListener('click', () => { void pasteCover(); });
    $('props-cover-save-btn')?.addEventListener('click', () => { void saveCover(); });
    $('props-cover-remove-btn')?.addEventListener('click', handleRemoveCover);

    const previewPanel = $('props-preview-stage')?.closest('.props-preview-panel');
    if (previewPanel) {
      const canAcceptDrop = (e) => active && activeTab === 'basic' && !saving && !draft.id3v2.remove &&
        e.dataTransfer?.types && [...e.dataTransfer.types].includes('Files');
      previewPanel.addEventListener('dragenter', e => {
        if (!canAcceptDrop(e)) return;
        e.preventDefault();
        e.stopPropagation();
        coverDragDepth++;
        setCoverDragActive(true);
      });
      previewPanel.addEventListener('dragover', e => {
        if (!canAcceptDrop(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setCoverDragActive(true);
      });
      previewPanel.addEventListener('dragleave', e => {
        if (!active || activeTab !== 'basic') return;
        e.stopPropagation();
        coverDragDepth--;
        if (coverDragDepth <= 0) setCoverDragActive(false);
      });
      previewPanel.addEventListener('drop', e => {
        if (!active || activeTab !== 'basic') return;
        e.preventDefault();
        e.stopPropagation();
        const files = e.dataTransfer?.files;
        setCoverDragActive(false);
        if (files?.length) void handleCoverDrop(files);
      });
    }

    $('tag-lyrics')?.addEventListener('input', () => {
      syncFormToDraft();
      updateLyricsUI();
      updateSaveButton();
    });
    $('tag-lyrics-clear-btn')?.addEventListener('click', () => {
      draft.lyrics = '';
      updateLyricsUI();
      updateSaveButton();
    });

    const formIds = [
      'tag-track', 'tag-track-total', 'tag-disk', 'tag-disk-total',
      'tag-title', 'tag-artist', 'tag-album', 'tag-genre', 'tag-year', 'tag-comment',
      'tag-url', 'tag-album-artist', 'tag-copyright', 'tag-publisher', 'tag-composer',
      'tag-conductor', 'tag-encoded-by', 'tag-mood', 'tag-catalog', 'tag-isrc',
      'tag-rating', 'tag-key', 'tag-track-gain', 'tag-bpm', 'tag-album-gain'
    ];
    for (const id of formIds) {
      const el = $(id);
      if (!el) continue;
      el.addEventListener('input', () => {
        syncFormToDraft();
        if (id === 'tag-track' && activeTab === 'id3v1') applyFieldConstraints();
        if (id === 'tag-url') updateInlineActionButtons();
        if ((id === 'tag-genre' || id === 'tag-mood') && openMenu?.kind === (id === 'tag-genre' ? 'genre' : 'mood')) {
          openMenu.kind = '';
          openComboDropdown(id === 'tag-genre' ? 'genre' : 'mood');
        }
        updateTabDots();
        updateSaveButton();
      });
    }

    $('tag-compilation')?.addEventListener('change', () => {
      syncFormToDraft();
      updateSaveButton();
    });

    $('tag-remove-checkbox')?.addEventListener('change', () => {
      syncFormToDraft();
      applyFieldConstraints();
      updateTabDots();
      updateLyricsUI();
      updateCoverUI();
      updateSaveButton();
    });

    $('tag-genre-btn')?.addEventListener('click', () => openComboDropdown('genre'));
    $('tag-mood-btn')?.addEventListener('click', () => openComboDropdown('mood'));
    $('tag-genre')?.addEventListener('click', () => {
      if (activeTab === 'id3v1' && !$('tag-genre').disabled) openComboDropdown('genre');
    });

    $('tag-copy-btn')?.addEventListener('click', openCopyMenu);
    $('tag-case-btn')?.addEventListener('click', openCaseMenu);
    $('tag-unknown-btn')?.addEventListener('click', openUnknownDrawer);
    $('tag-unknown-close-btn')?.addEventListener('click', closeUnknownDrawer);
    $('tag-url-open-btn')?.addEventListener('click', handleOpenUrl);
    $('tag-calc-gain-btn')?.addEventListener('click', () => { void handleAnalyzeGain(); });
    $('tag-calc-bpm-btn')?.addEventListener('click', () => { void handleAnalyzeBpm(); });

    document.addEventListener('pointerdown', e => {
      if (!openMenu) return;
      if (openMenu.menu.contains(e.target)) return;
      if (openMenu.trigger && openMenu.trigger.contains(e.target)) return;
      if (openMenu.anchor && openMenu.anchor.contains(e.target) && (openMenu.kind === 'genre' || openMenu.kind === 'mood')) return;
      closeMenu();
    });

    document.addEventListener('keydown', e => {
      if (!openMenu) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        highlightMenu(openMenu.activeIndex + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        highlightMenu(e.key === 'Home' ? 0 : openMenu.buttons.length - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        openMenu.buttons[openMenu.activeIndex]?.click();
      } else if (e.key === 'Tab') {
        closeMenu();
      }
    }, true);

    $('modal-properties')?.querySelector('.modal-body')?.addEventListener('scroll', () => {
      if (openMenu) positionMenu(openMenu.anchor, openMenu.menu);
    }, { passive: true });
    window.addEventListener('resize', () => {
      if (openMenu) positionMenu(openMenu.anchor, openMenu.menu);
    });
  }

  bindEvents();

  return {
    open,
    reset,
    save,
    pasteCover,
    isActive: () => active,
    isSaving: () => active && saving,
    isBasicTab: () => active && activeTab === 'basic' && !unknownOpen,
    isDirty,
    hasOpenOverlay,
    closeOverlays,
    localize
  };
})();
