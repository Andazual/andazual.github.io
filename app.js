const state = {
  records: [],
  filtered: [],
  selectedOccurrence: null,
  icsColors: null,
  worldCountries: null,

  map: null,
  markerLayer: null,
  osmBase: null,
  localCountriesBase: null,
  blankBase: null,

  paleoCoastlineLayer: null,
  paleoCoastlineCache: new Map(),
  paleoCoastlineRequestId: 0,

  livePaleoPointCoords: new Map(),
  livePaleoPointCache: new Map(),
  paleoPointRequestId: 0
};

const els = {
  mapMode: document.getElementById('mapMode'),
  paleoAge: document.getElementById('paleoAge'),
  paleoAgeLabel: document.getElementById('paleoAgeLabel'),
  ageWindow: document.getElementById('ageWindow'),
  taxonFilter: document.getElementById('taxonFilter'),
  binFilter: document.getElementById('binFilter'),
  intervalFilter: document.getElementById('intervalFilter'),
  intervalSearch: document.getElementById('intervalSearch'),
  oldestAge: document.getElementById('oldestAge'),
  youngestAge: document.getElementById('youngestAge'),
  keywordSearch: document.getElementById('keywordSearch'),
  placeSearch: document.getElementById('placeSearch'),
  resetBtn: document.getElementById('resetBtn'),
  downloadBtn: document.getElementById('downloadBtn'),
  statRecords: document.getElementById('statRecords'),
  statCollections: document.getElementById('statCollections'),
  statReferences: document.getElementById('statReferences'),
  statTaxa: document.getElementById('statTaxa'),
  mapMeta: document.getElementById('mapMeta'),
  timelineChart: document.getElementById('timelineChart'),
  recordDetail: document.getElementById('recordDetail'),
  recordsTableBody: document.querySelector('#recordsTable tbody')
};

const GWS_MODEL = 'ZAHIROVIC2022';
const DEFAULT_PALEO_AGE_MA = 100;
const DEFAULT_MAX_PALEO_AGE_MA = 205;

function toNum(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function escapeCssIdentifier(value) {
  if (window.CSS && typeof window.CSS.escape === 'function') {
    return CSS.escape(String(value));
  }

  return String(value).replace(/["\\]/g, '\\$&');
}

async function loadJSON(path, options = {}) {
  const { optional = false, fallback = null } = options;

  try {
    const response = await fetch(path);

    if (!response.ok) {
      throw new Error(`Failed to load ${path}: ${response.status}`);
    }

    return await response.json();
  } catch (err) {
    if (optional) {
      console.warn(err);
      return fallback;
    }

    throw err;
  }
}

function normalizeRecord(r) {
  return {
    ...r,
    occurrence_no: r.occurrence_no,
    collection_no: r.collection_no,
    reference_no: r.reference_no,
    accepted_name: r.accepted_name || '',
    identified_name: r.identified_name || '',
    accepted_rank: r.accepted_rank || '',
    early_interval: r.early_interval || '',
    late_interval: r.late_interval || '',
    major_bin: r.major_bin || 'Unknown',
    location_label: r.location_label || '',
    country_code: r.country_code || '',
    state: r.state || '',
    county: r.county || '',
    formation: r.formation || '',
    environment: r.environment || '',
    occurrence_comments: r.occurrence_comments || '',
    geology_comments: r.geology_comments || '',
    raw_status: r.raw_status || '',
    min_ma: toNum(r.min_ma),
    max_ma: toNum(r.max_ma),
    mid_ma: toNum(r.mid_ma),
    lng: toNum(r.lng),
    lat: toNum(r.lat),
    paleolng: toNum(r.paleolng),
    paleolat: toNum(r.paleolat)
  };
}

function uniqueSorted(values) {
  return Array.from(
    new Set(values.filter(v => v !== null && v !== undefined && v !== ''))
  ).sort((a, b) => String(a).localeCompare(String(b)));
}

function getSliderMaxAge() {
  if (!els.paleoAge) return DEFAULT_MAX_PALEO_AGE_MA;

  const maxAge = Number(els.paleoAge.max);

  return Number.isFinite(maxAge) ? maxAge : DEFAULT_MAX_PALEO_AGE_MA;
}

function getSelectedPaleoAge() {
  if (!els.paleoAge) return null;

  const sliderValue = Number(els.paleoAge.value);
  const maxAge = getSliderMaxAge();

  if (!Number.isFinite(sliderValue)) return null;

  // Important:
  // Slider raw value goes 0 → 205 from left to right.
  // Scientific age goes 205 Ma → 0 Ma from left to right.
  return maxAge - sliderValue;
}

function setPaleoAgeFromMa(ageMa) {
  if (!els.paleoAge) return;

  const maxAge = getSliderMaxAge();
  const cleanAge = Math.max(0, Math.min(maxAge, Number(ageMa)));

  if (!Number.isFinite(cleanAge)) return;

  els.paleoAge.value = String(maxAge - cleanAge);
  updatePaleoAgeLabel();
}

function updatePaleoAgeLabel() {
  const selectedAgeMa = getSelectedPaleoAge();

  if (els.paleoAgeLabel && Number.isFinite(selectedAgeMa)) {
    els.paleoAgeLabel.textContent = `${selectedAgeMa} Ma`;
  }
}

function setDefaultAgeFilters() {
  const oldestCandidates = state.records
    .map(r => Number.isFinite(r.max_ma) ? r.max_ma : r.mid_ma)
    .filter(v => Number.isFinite(v));

  const youngestCandidates = state.records
    .map(r => Number.isFinite(r.min_ma) ? r.min_ma : r.mid_ma)
    .filter(v => Number.isFinite(v));

  if (oldestCandidates.length > 0 && youngestCandidates.length > 0) {
    if (els.oldestAge) {
      els.oldestAge.value = Math.ceil(Math.max(...oldestCandidates)).toFixed(1);
    }

    if (els.youngestAge) {
      els.youngestAge.value = Math.floor(Math.min(...youngestCandidates)).toFixed(1);
    }
  }
}

function buildIntervalOrder(records) {
  const intervalStats = new Map();

  records.forEach(r => {
    [r.early_interval, r.late_interval].forEach(interval => {
      if (!interval) return;

      const ageCandidates = [r.mid_ma, r.max_ma, r.min_ma].filter(v => Number.isFinite(v));
      if (ageCandidates.length === 0) return;

      const age = ageCandidates[0];

      if (!intervalStats.has(interval)) {
        intervalStats.set(interval, []);
      }

      intervalStats.get(interval).push(age);
    });
  });

  const intervalRows = Array.from(intervalStats.entries()).map(([name, ages]) => {
    const meanAge = ages.reduce((a, b) => a + b, 0) / ages.length;
    return { name, meanAge };
  });

  intervalRows.sort((a, b) => b.meanAge - a.meanAge);

  return intervalRows.map(d => d.name);
}

function appendOptions(selectEl, values) {
  if (!selectEl) return;

  const firstOption = selectEl.querySelector('option');
  selectEl.innerHTML = '';

  if (firstOption) {
    selectEl.appendChild(firstOption);
  }

  values.forEach(value => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = value;
    selectEl.appendChild(opt);
  });
}

function initFilters() {
  appendOptions(els.intervalFilter, buildIntervalOrder(state.records));
  appendOptions(els.taxonFilter, uniqueSorted(state.records.map(r => r.accepted_name)));

  const preferredBinOrder = [
    'Triassic',
    'Jurassic',
    'Cretaceous',
    'Paleogene',
    'Neogene',
    'Quaternary',
    'Holocene',
    'Unknown'
  ];

  const rawBins = Array.from(
    new Set(state.records.map(r => r.major_bin).filter(Boolean))
  );

  const bins = rawBins.sort((a, b) => {
    const ai = preferredBinOrder.indexOf(a);
    const bi = preferredBinOrder.indexOf(b);

    const aRank = ai === -1 ? 999 : ai;
    const bRank = bi === -1 ? 999 : bi;

    if (aRank !== bRank) return aRank - bRank;

    return String(a).localeCompare(String(b));
  });

  appendOptions(els.binFilter, bins);

  setDefaultAgeFilters();
  setPaleoAgeFromMa(DEFAULT_PALEO_AGE_MA);
}

function recordOverlapsSelectedAge(record, selectedAgeMa) {
  const maxMa = Number(record.max_ma);
  const minMa = Number(record.min_ma);
  const midMa = Number(record.mid_ma);
  const ageWindowValue = els.ageWindow ? els.ageWindow.value : 'contains';

  if (ageWindowValue === 'contains') {
    if (!Number.isFinite(maxMa) || !Number.isFinite(minMa)) return false;
    return selectedAgeMa <= maxMa && selectedAgeMa >= minMa;
  }

  const windowMa = Number(ageWindowValue);

  if (!Number.isFinite(midMa) || !Number.isFinite(windowMa)) return false;

  return Math.abs(midMa - selectedAgeMa) <= windowMa;
}

async function fetchPaleoCoastlines(ageMa) {
  const roundedAge = Math.round(Number(ageMa));

  if (!Number.isFinite(roundedAge)) {
    throw new Error('Invalid paleomap age');
  }

  if (state.paleoCoastlineCache.has(roundedAge)) {
    return state.paleoCoastlineCache.get(roundedAge);
  }

  const url =
    `https://gws.gplates.org/reconstruct/coastlines/` +
    `?time=${roundedAge}&model=${GWS_MODEL}&wrap=true`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Could not fetch GPlates coastlines for ${roundedAge} Ma`);
  }

  const geojson = await response.json();

  state.paleoCoastlineCache.set(roundedAge, geojson);

  return geojson;
}


function bringMarkerLayerToFront() {
  if (!state.markerLayer) return;

  // L.layerGroup() does not always expose bringToFront().
  // Bring each circle marker/path forward instead.
  state.markerLayer.eachLayer(layer => {
    if (layer && typeof layer.bringToFront === 'function') {
      layer.bringToFront();
    }
  });
}

async function showPaleoCoastlines(ageMa) {
  if (!state.map) return;

  const requestId = ++state.paleoCoastlineRequestId;
  const roundedAge = Math.round(Number(ageMa));
  const geojson = await fetchPaleoCoastlines(roundedAge);

  if (requestId !== state.paleoCoastlineRequestId) return;

  if (state.paleoCoastlineLayer) {
    state.map.removeLayer(state.paleoCoastlineLayer);
    state.paleoCoastlineLayer = null;
  }

  state.paleoCoastlineLayer = L.geoJSON(geojson, {
    style: {
      color: '#334155',
      weight: 1,
      opacity: 0.85,
      fillOpacity: 0
    }
  }).addTo(state.map);

  bringMarkerLayerToFront();
}

function clearPaleoCoastlines() {
  state.paleoCoastlineRequestId++;

  if (state.map && state.paleoCoastlineLayer) {
    state.map.removeLayer(state.paleoCoastlineLayer);
    state.paleoCoastlineLayer = null;
  }
}

async function fetchLivePaleoPointCoords(records, ageMa) {
  const roundedAge = Math.round(Number(ageMa));

  if (!Number.isFinite(roundedAge)) {
    throw new Error('Invalid paleomap age');
  }

  const validRecords = records.filter(r =>
    Number.isFinite(r.lng) &&
    Number.isFinite(r.lat)
  );

  if (validRecords.length === 0) {
    return new Map();
  }

  const cacheKey =
    `${roundedAge}|${validRecords.map(r => `${r.occurrence_no}:${r.lng}:${r.lat}`).join(';')}`;

  if (state.livePaleoPointCache.has(cacheKey)) {
    return state.livePaleoPointCache.get(cacheKey);
  }

  const result = new Map();
  const chunkSize = 80;

  for (let i = 0; i < validRecords.length; i += chunkSize) {
    const chunk = validRecords.slice(i, i + chunkSize);

    const lons = chunk.map(r => r.lng).join(',');
    const lats = chunk.map(r => r.lat).join(',');

    const url =
      `https://gws.gplates.org/reconstruct/reconstruct_points/` +
      `?lons=${encodeURIComponent(lons)}` +
      `&lats=${encodeURIComponent(lats)}` +
      `&time=${roundedAge}` +
      `&model=${encodeURIComponent(GWS_MODEL)}` +
      `&return_null_points=true`;

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`Could not reconstruct fossil points for ${roundedAge} Ma`);
    }

    const data = await response.json();

    let coordinates = [];

    if (data.type === 'MultiPoint' && Array.isArray(data.coordinates)) {
      coordinates = data.coordinates;
    } else if (data.type === 'FeatureCollection' && Array.isArray(data.features)) {
      coordinates = data.features
        .map(feature => feature.geometry && feature.geometry.coordinates)
        .filter(Boolean);
    } else if (Array.isArray(data.coordinates)) {
      coordinates = data.coordinates;
    }

    chunk.forEach((record, index) => {
      const coord = coordinates[index];

      if (!Array.isArray(coord) || coord.length < 2) return;

      const lon = Number(coord[0]);
      const lat = Number(coord[1]);

      // Some GPlates responses can include placeholder invalid coordinates.
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
      if (Math.abs(lon) > 180 || Math.abs(lat) > 90) return;

      // GPlates returns GeoJSON coordinates as [longitude, latitude].
      // Leaflet needs [latitude, longitude].
      result.set(record.occurrence_no, [lat, lon]);
    });
  }

  state.livePaleoPointCache.set(cacheKey, result);

  return result;
}

function filteredRecords() {
  const mapMode = els.mapMode ? els.mapMode.value : 'modern';
  const taxon = els.taxonFilter ? els.taxonFilter.value : 'ALL';
  const intervalSpecific = els.intervalFilter ? els.intervalFilter.value : 'ALL';
  const bin = els.binFilter ? els.binFilter.value : 'ALL';
  const intervalQ = els.intervalSearch ? els.intervalSearch.value.trim().toLowerCase() : '';
  const keywordQ = els.keywordSearch ? els.keywordSearch.value.trim().toLowerCase() : '';
  const placeQ = els.placeSearch ? els.placeSearch.value.trim().toLowerCase() : '';
  const oldest = els.oldestAge ? parseFloat(els.oldestAge.value) : NaN;
  const youngest = els.youngestAge ? parseFloat(els.youngestAge.value) : NaN;
  const selectedPaleoAge = getSelectedPaleoAge();

  return state.records.filter(r => {
    if (taxon !== 'ALL' && r.accepted_name !== taxon) return false;
    if (bin !== 'ALL' && r.major_bin !== bin) return false;

    if (intervalSpecific !== 'ALL') {
      const matchesEarly = r.early_interval === intervalSpecific;
      const matchesLate = r.late_interval === intervalSpecific;

      if (!matchesEarly && !matchesLate) return false;
    }

    const recordOldest = Number.isFinite(r.max_ma) ? r.max_ma : r.mid_ma;
    const recordYoungest = Number.isFinite(r.min_ma) ? r.min_ma : r.mid_ma;

    if (
      Number.isFinite(oldest) &&
      Number.isFinite(recordYoungest) &&
      recordYoungest > oldest
    ) {
      return false;
    }

    if (
      Number.isFinite(youngest) &&
      Number.isFinite(recordOldest) &&
      recordOldest < youngest
    ) {
      return false;
    }

    if (mapMode === 'paleo-time') {
      if (!Number.isFinite(selectedPaleoAge)) return false;
      if (!recordOverlapsSelectedAge(r, selectedPaleoAge)) return false;
    }

    if (intervalQ) {
      const intervalText =
        `${r.early_interval || ''} ${r.late_interval || ''}`.toLowerCase();

      if (!intervalText.includes(intervalQ)) return false;
    }

    if (placeQ) {
      const placeText =
        `${r.location_label || ''} ${r.country_code || ''} ${r.state || ''} ${r.county || ''}`
          .toLowerCase();

      if (!placeText.includes(placeQ)) return false;
    }

    if (keywordQ) {
      const text =
        `${r.formation || ''} ${r.environment || ''} ${r.occurrence_comments || ''} ${r.geology_comments || ''} ${r.identified_name || ''}`
          .toLowerCase();

      if (!text.includes(keywordQ)) return false;
    }

    if (mapMode === 'modern') {
      return Number.isFinite(r.lng) && Number.isFinite(r.lat);
    }

    if (mapMode === 'paleo') {
      return Number.isFinite(r.paleolng) && Number.isFinite(r.paleolat);
    }

    if (mapMode === 'paleo-time') {
      // Live GPlates reconstruction uses present-day coordinates.
      return Number.isFinite(r.lng) && Number.isFinite(r.lat);
    }

    return false;
  });
}

function renderStats(records) {
  if (els.statRecords) {
    els.statRecords.textContent = records.length.toLocaleString();
  }

  if (els.statCollections) {
    els.statCollections.textContent =
      new Set(records.map(r => r.collection_no)).size.toLocaleString();
  }

  if (els.statReferences) {
    els.statReferences.textContent =
      new Set(records.map(r => r.reference_no)).size.toLocaleString();
  }

  if (els.statTaxa) {
    els.statTaxa.textContent =
      new Set(records.map(r => r.accepted_name)).size.toLocaleString();
  }
}

function initLeafletMap() {
  state.map = L.map('map', {
    center: [10, 0],
    zoom: 2,
    worldCopyJump: true
  });

  state.map.attributionControl.setPrefix('');

  state.osmBase = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  });

  state.localCountriesBase = state.worldCountries
    ? L.geoJSON(state.worldCountries, {
        style: function () {
          return {
            color: '#444444',
            weight: 1,
            fillColor: '#7ecb7e',
            fillOpacity: 0.2
          };
        }
      })
    : L.layerGroup();

  state.blankBase = L.layerGroup();

  state.osmBase.addTo(state.map);
  state.markerLayer = L.layerGroup().addTo(state.map);

  L.control.layers(
    {
      'Online modern map': state.osmBase,
      'Offline modern countries': state.localCountriesBase,
      'Blank paleomap background': state.blankBase
    },
    {
      'Fossil points': state.markerLayer
    },
    {
      collapsed: true
    }
  ).addTo(state.map);

  setTimeout(() => {
    state.map.invalidateSize();
  }, 200);
}

function setBaseLayerForMapMode(mapMode) {
  if (!state.map) return;

  [state.osmBase, state.localCountriesBase, state.blankBase].forEach(layer => {
    if (layer && state.map.hasLayer(layer)) {
      state.map.removeLayer(layer);
    }
  });

  if (mapMode === 'modern') {
    state.osmBase.addTo(state.map);
  } else {
    state.blankBase.addTo(state.map);
  }

  bringMarkerLayerToFront();
}

function getCoords(record) {
  const mapMode = els.mapMode ? els.mapMode.value : 'modern';

  if (mapMode === 'modern') {
    if (Number.isFinite(record.lat) && Number.isFinite(record.lng)) {
      return [record.lat, record.lng];
    }
  }

  if (mapMode === 'paleo') {
    if (Number.isFinite(record.paleolat) && Number.isFinite(record.paleolng)) {
      return [record.paleolat, record.paleolng];
    }
  }

  if (mapMode === 'paleo-time') {
    const liveCoords = state.livePaleoPointCoords.get(record.occurrence_no);

    if (liveCoords) {
      return liveCoords;
    }

    // Fallback only if live reconstruction fails.
    if (Number.isFinite(record.paleolat) && Number.isFinite(record.paleolng)) {
      return [record.paleolat, record.paleolng];
    }
  }

  return null;
}

function getBinColor(bin) {
  if (!state.icsColors || !state.icsColors.major_bin) {
    return '#808080';
  }

  return state.icsColors.major_bin[bin] || '#808080';
}

function getRecordColor(record) {
  if (!state.icsColors) {
    return '#c62828';
  }

  const early = record.early_interval || '';
  const late = record.late_interval || '';
  const major = record.major_bin || 'Unknown';

  if (early && state.icsColors.interval && state.icsColors.interval[early]) {
    return state.icsColors.interval[early];
  }

  if (late && state.icsColors.interval && state.icsColors.interval[late]) {
    return state.icsColors.interval[late];
  }

  if (state.icsColors.major_bin && state.icsColors.major_bin[major]) {
    return state.icsColors.major_bin[major];
  }

  return '#808080';
}

function drawRecordMarkers(records) {
  if (!state.markerLayer) return 0;

  state.markerLayer.clearLayers();

  const bounds = [];
  let markerCount = 0;

  records.forEach(r => {
    const coords = getCoords(r);

    if (!coords) return;

    markerCount++;

    const isSelected = state.selectedOccurrence === r.occurrence_no;

    const marker = L.circleMarker(coords, {
      radius: isSelected ? 8 : 5,
      color: '#111111',
      weight: isSelected ? 2 : 1,
      fillColor: isSelected ? '#ffea00' : getRecordColor(r),
      fillOpacity: 0.95
    });

    marker.bindPopup(`
      <strong>${escapeHtml(r.accepted_name || '')}</strong><br>
      Occurrence: ${escapeHtml(r.occurrence_no || '')}<br>
      Interval: ${escapeHtml([r.early_interval, r.late_interval].filter(Boolean).join(' → '))}<br>
      Location: ${escapeHtml(r.location_label || '')}<br>
      Formation: ${escapeHtml(r.formation || '')}
    `);

    marker.on('click', () => selectRecord(r.occurrence_no));

    marker.addTo(state.markerLayer);
    bounds.push(coords);
  });

  if (bounds.length > 0) {
    state.map.fitBounds(bounds, {
      padding: [20, 20],
      maxZoom: 5
    });
  } else {
    state.map.setView([10, 0], 2);
  }

  bringMarkerLayerToFront();

  return markerCount;
}

function renderMap(records) {
  if (!state.map) initLeafletMap();

  const mapMode = els.mapMode ? els.mapMode.value : 'modern';

  setBaseLayerForMapMode(mapMode);

  if (mapMode === 'modern') {
    state.paleoPointRequestId++;
    state.livePaleoPointCoords = new Map();
    clearPaleoCoastlines();

    if (els.mapMeta) {
      els.mapMeta.textContent = 'Modern coordinates';
    }

    const markerCount = drawRecordMarkers(records);

    if (els.mapMeta) {
      els.mapMeta.textContent += ` | points drawn: ${markerCount}`;
    }

    return;
  }

  if (mapMode === 'paleo') {
    state.paleoPointRequestId++;
    state.livePaleoPointCoords = new Map();
    clearPaleoCoastlines();

    if (els.mapMeta) {
      els.mapMeta.textContent =
        'Stored dataset paleocoordinates. Modern basemap hidden.';
    }

    const markerCount = drawRecordMarkers(records);

    if (els.mapMeta) {
      els.mapMeta.textContent += ` | points drawn: ${markerCount}`;
    }

    return;
  }

  if (mapMode === 'paleo-time') {
    const selectedAgeMa = getSelectedPaleoAge();

    state.markerLayer.clearLayers();

    if (!Number.isFinite(selectedAgeMa)) {
      if (els.mapMeta) {
        els.mapMeta.textContent =
          'Paleomap time slice selected, but no valid age was provided.';
      }

      return;
    }

    const requestId = ++state.paleoPointRequestId;

    if (els.mapMeta) {
      els.mapMeta.textContent =
        `Paleomap time slice: ${selectedAgeMa} Ma | model: ${GWS_MODEL} | loading reconstructed points...`;
    }

    showPaleoCoastlines(selectedAgeMa).catch(err => {
      console.error(err);

      if (els.mapMeta) {
        els.mapMeta.textContent += ' | coastline layer failed to load';
      }
    });

    fetchLivePaleoPointCoords(records, selectedAgeMa)
      .then(coordMap => {
        if (requestId !== state.paleoPointRequestId) return;

        state.livePaleoPointCoords = coordMap;

        const markerCount = drawRecordMarkers(records);

        if (els.mapMeta) {
          els.mapMeta.textContent =
            `Paleomap time slice: ${selectedAgeMa} Ma | model: ${GWS_MODEL} | live reconstructed points | points drawn: ${markerCount}`;
        }
      })
      .catch(err => {
        console.error(err);

        if (requestId !== state.paleoPointRequestId) return;

        state.livePaleoPointCoords = new Map();

        const markerCount = drawRecordMarkers(records);

        if (els.mapMeta) {
          els.mapMeta.textContent =
            `Paleomap time slice: ${selectedAgeMa} Ma | model: ${GWS_MODEL} | point reconstruction failed, using stored paleocoordinates | points drawn: ${markerCount}`;
        }
      });

    return;
  }
}

function renderLegend(records) {
  const legend = document.getElementById('mapLegend');

  if (!legend || !state.icsColors) return;

  const majors = Array.from(
    new Set(records.map(r => r.major_bin).filter(Boolean))
  );

  legend.innerHTML = majors.map(name => {
    const color =
      (state.icsColors.major_bin && state.icsColors.major_bin[name]) ||
      '#808080';

    return `
      <span style="display:inline-flex;align-items:center;margin-right:12px;">
        <span style="display:inline-block;width:12px;height:12px;background:${color};border:1px solid #333;margin-right:6px;"></span>
        ${escapeHtml(name)}
      </span>
    `;
  }).join('');
}

function renderTimeline(records) {
  if (!els.timelineChart) return;

  const container = els.timelineChart;

  container.innerHTML = '';

  const counts = {};

  records.forEach(r => {
    counts[r.major_bin] = (counts[r.major_bin] || 0) + 1;
  });

  const preferredOrder = [
    'Triassic',
    'Jurassic',
    'Cretaceous',
    'Paleogene',
    'Neogene',
    'Quaternary',
    'Holocene',
    'Unknown'
  ];

  const entries = Object.entries(counts).sort((a, b) => {
    const ai = preferredOrder.indexOf(a[0]);
    const bi = preferredOrder.indexOf(b[0]);

    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
  });

  const maxCount = Math.max(1, ...entries.map(([_, count]) => count));

  entries.forEach(([bin, count]) => {
    const color = getBinColor(bin);

    const row = document.createElement('div');

    row.className = 'timeline-row';

    row.innerHTML = `
      <div class="timeline-label">
        <span class="timeline-swatch" style="background:${color};"></span>
        ${escapeHtml(bin)}
      </div>
      <div class="timeline-bar-wrap">
        <div class="timeline-bar" style="width:${(count / maxCount) * 100}%; background:${color};"></div>
      </div>
      <div>${count}</div>
    `;

    container.appendChild(row);
  });
}

function fmtAge(r) {
  if (Number.isFinite(r.max_ma) && Number.isFinite(r.min_ma)) {
    return `${r.max_ma}–${r.min_ma} Ma`;
  }

  if (Number.isFinite(r.mid_ma)) {
    return `${r.mid_ma} Ma`;
  }

  return '–';
}

function renderTable(records) {
  if (!els.recordsTableBody) return;

  const tbody = els.recordsTableBody;

  tbody.innerHTML = '';

  records
    .slice()
    .sort((a, b) => {
      const bAge = Number.isFinite(b.mid_ma) ? b.mid_ma : -Infinity;
      const aAge = Number.isFinite(a.mid_ma) ? a.mid_ma : -Infinity;

      return bAge - aAge;
    })
    .forEach(r => {
      const tr = document.createElement('tr');

      if (state.selectedOccurrence === r.occurrence_no) {
        tr.classList.add('selected');
      }

      tr.dataset.occ = r.occurrence_no;

      tr.innerHTML = `
        <td>${escapeHtml(r.occurrence_no || '')}</td>
        <td>${escapeHtml(r.accepted_name || '')}</td>
        <td>${escapeHtml(r.identified_name || '')}</td>
        <td>${escapeHtml(fmtAge(r))}</td>
        <td>${escapeHtml([r.early_interval, r.late_interval].filter(Boolean).join(' → '))}</td>
        <td>${escapeHtml(r.location_label || '')}</td>
        <td>${escapeHtml(r.formation || '')}</td>
        <td>${escapeHtml(r.environment || '')}</td>
        <td>${escapeHtml(r.reference_no || '')}</td>
      `;

      tr.addEventListener('click', () => selectRecord(r.occurrence_no));

      tbody.appendChild(tr);
    });
}

function renderDetail(record) {
  if (!els.recordDetail) return;

  if (!record) {
    els.recordDetail.textContent = 'Click a point or row to inspect a record.';
    return;
  }

  els.recordDetail.innerHTML = `
    <dl>
      <dt>Occurrence</dt><dd>${escapeHtml(record.occurrence_no || '')}</dd>
      <dt>Accepted</dt><dd>${escapeHtml(record.accepted_name || '')}</dd>
      <dt>Identified</dt><dd>${escapeHtml(record.identified_name || '')}</dd>
      <dt>Age</dt><dd>${escapeHtml(fmtAge(record))} (${escapeHtml(record.major_bin || '')})</dd>
      <dt>Interval</dt><dd>${escapeHtml([record.early_interval, record.late_interval].filter(Boolean).join(' → '))}</dd>
      <dt>Location</dt><dd>${escapeHtml(record.location_label || '')}</dd>
      <dt>Formation</dt><dd>${escapeHtml(record.formation || '')}</dd>
      <dt>Environment</dt><dd>${escapeHtml(record.environment || '')}</dd>
      <dt>Modern coords</dt><dd>${Number.isFinite(record.lng) && Number.isFinite(record.lat) ? `${record.lng}, ${record.lat}` : '–'}</dd>
      <dt>Stored paleo coords</dt><dd>${Number.isFinite(record.paleolng) && Number.isFinite(record.paleolat) ? `${record.paleolng}, ${record.paleolat}` : '–'}</dd>
      <dt>Comments</dt><dd>${escapeHtml(record.occurrence_comments || record.geology_comments || '–')}</dd>
      <dt>Reference</dt><dd>${escapeHtml(record.reference_no || '–')}</dd>
      <dt>Status</dt><dd>${escapeHtml(record.raw_status || '')}</dd>
    </dl>
  `;
}

function selectRecord(occurrenceNo) {
  state.selectedOccurrence = occurrenceNo;

  const rec =
    state.filtered.find(r => r.occurrence_no === occurrenceNo) ||
    state.records.find(r => r.occurrence_no === occurrenceNo);

  renderAll(rec);

  const row = document.querySelector(
    `tr[data-occ="${escapeCssIdentifier(occurrenceNo)}"]`
  );

  if (row) {
    row.scrollIntoView({ block: 'nearest' });
  }
}

function renderAll(detailRecord = null) {
  state.filtered = filteredRecords();

  renderStats(state.filtered);
  renderMap(state.filtered);
  renderTimeline(state.filtered);
  renderTable(state.filtered);
  renderDetail(
    detailRecord ||
    state.filtered.find(r => r.occurrence_no === state.selectedOccurrence)
  );
  renderLegend(state.filtered);
}

function resetFilters() {
  if (els.mapMode) els.mapMode.value = 'modern';
  if (els.taxonFilter) els.taxonFilter.value = 'ALL';
  if (els.binFilter) els.binFilter.value = 'ALL';
  if (els.intervalFilter) els.intervalFilter.value = 'ALL';
  if (els.intervalSearch) els.intervalSearch.value = '';
  if (els.keywordSearch) els.keywordSearch.value = '';
  if (els.placeSearch) els.placeSearch.value = '';

  setPaleoAgeFromMa(DEFAULT_PALEO_AGE_MA);

  if (els.ageWindow) els.ageWindow.value = 'contains';

  setDefaultAgeFilters();

  state.selectedOccurrence = null;

  renderAll(null);
}

function downloadFilteredCsv() {
  const columns = [
    'occurrence_no',
    'collection_no',
    'accepted_name',
    'identified_name',
    'accepted_rank',
    'early_interval',
    'late_interval',
    'max_ma',
    'min_ma',
    'mid_ma',
    'major_bin',
    'lng',
    'lat',
    'paleolng',
    'paleolat',
    'country_code',
    'state',
    'county',
    'formation',
    'environment',
    'occurrence_comments',
    'reference_no',
    'raw_status'
  ];

  const lines = [columns.join(',')];

  state.filtered.forEach(r => {
    const row = columns.map(col => {
      const val = r[col] ?? '';
      const text = String(val).replaceAll('"', '""');

      return `"${text}"`;
    });

    lines.push(row.join(','));
  });

  const blob = new Blob([lines.join('\n')], {
    type: 'text/csv;charset=utf-8;'
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');

  a.href = url;
  a.download = 'araucaria_atlas_filtered_records.csv';
  a.click();

  URL.revokeObjectURL(url);
}

function addEventListeners() {
  [
    els.mapMode,
    els.paleoAge,
    els.ageWindow,
    els.taxonFilter,
    els.binFilter,
    els.intervalFilter,
    els.intervalSearch,
    els.oldestAge,
    els.youngestAge,
    els.keywordSearch,
    els.placeSearch
  ]
    .filter(Boolean)
    .forEach(el => {
      el.addEventListener('input', () => {
        updatePaleoAgeLabel();
        renderAll();
      });
    });

  if (els.resetBtn) {
    els.resetBtn.addEventListener('click', resetFilters);
  }

  if (els.downloadBtn) {
    els.downloadBtn.addEventListener('click', downloadFilteredCsv);
  }
}

async function init() {
  const [recordsData, countriesData, icsColorsData] = await Promise.all([
    loadJSON('data/records.json'),
    loadJSON('data/world_countries.geojson', {
      optional: true,
      fallback: null
    }),
    loadJSON('data/ics_colors.json', {
      optional: true,
      fallback: null
    })
  ]);

  state.records = recordsData.map(normalizeRecord);
  state.worldCountries = countriesData;
  state.icsColors = icsColorsData;

  initFilters();
  addEventListeners();
  renderAll();
}

init().catch(err => {
  console.error(err);

  if (els.mapMeta) {
    els.mapMeta.textContent =
      'Initialization failed. Check browser console (F12).';
  }
});