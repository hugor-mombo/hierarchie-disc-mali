// Correspondance des indicateurs CHT ↔ éléments de données DHIS2 (fonctions pures, sans accès réseau ni base).
// Une ligne relie un indicateur CHT (`indicator_name`, colonne de la vue PostgreSQL lue par OpenFn)
// à une cible DHIS2 : dataset, élément de données, combinaison de catégories (COC) et d'attributs (AOC).
import {csv} from './exports.mjs';

export const WORKFLOWS = [
  ['asc', 'ASC — DHIS2 Sync'],
  ['superviseur', 'Superviseurs — DHIS2 Supervisor Sync'],
  ['sebac', 'SEBAC — DHIS2 SEBAC Sync']
];
export const STATUSES = {
  valide: 'Valide',
  incomplet: 'Sans indicateur CHT',
  invalide: 'Invalide',
  non_verifie: 'Non vérifié (métadonnées DHIS2 absentes)',
  termine: 'Validité terminée',
  inactif: 'Inactif'
};
export const UID = /^[A-Za-z][A-Za-z0-9]{10}$/;
export const INDICATOR = /^[a-z0-9_]{1,120}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isWorkflow(value) {
  return WORKFLOWS.some(([id]) => id === value);
}

// ---------- Métadonnées DHIS2 ----------

const cocList = combo => (combo?.categoryOptionCombos || [])
  .filter(c => c?.id)
  .map(c => ({id: c.id, name: c.name || c.id}))
  .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

// Normalise un dataset tel que renvoyé par /api/dataSets (avec dataSetElements).
// La combinaison de catégories d'un élément peut être surchargée au niveau du dataset.
export function normalizeDataset(d) {
  if (!d?.id || !UID.test(d.id)) throw Error('Dataset DHIS2 invalide dans la réponse.');
  const elements = (d.dataSetElements || []).map(dse => {
    const de = dse.dataElement || {};
    const combo = dse.categoryCombo?.categoryOptionCombos ? dse.categoryCombo : de.categoryCombo;
    return {
      id: de.id, name: de.name || de.id, valueType: de.valueType || '', aggregationType: de.aggregationType || '',
      zeroIsSignificant: !!de.zeroIsSignificant, categoryCombo: combo?.name || '', cocs: cocList(combo)
    };
  }).filter(e => e.id && UID.test(e.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  return {
    id: d.id, name: d.name || d.id, periodType: d.periodType || '',
    attributeCombo: d.categoryCombo?.name || '', aocs: cocList(d.categoryCombo), elements
  };
}

export const DATASET_FIELDS = 'id,name,periodType,categoryCombo[id,name,categoryOptionCombos[id,name]],' +
  'dataSetElements[categoryCombo[id,name,categoryOptionCombos[id,name]],' +
  'dataElement[id,name,valueType,aggregationType,zeroIsSignificant,categoryCombo[id,name,categoryOptionCombos[id,name]]]]';

// ---------- Validation ----------

function overlaps(a, b) {
  const from = r => r.valid_from || '0000-01-01', to = r => r.valid_to || '9999-12-31';
  return from(a) <= to(b) && from(b) <= to(a);
}
const targetKey = r => [r.dataelement_uid, r.coc_uid, r.aoc_uid].join('.');

// Ajoute à chaque ligne `status`, `issues` et les libellés DHIS2 (`names`).
export function validateMappings(rows, metadata, today = new Date().toISOString().slice(0, 10)) {
  const datasets = new Map((metadata?.datasets || []).map(d => [d.id, d]));
  const active = rows.filter(r => r.active);
  return rows.map(r => {
    const issues = [];
    const ds = datasets.get(r.dataset_uid);
    const de = ds?.elements.find(e => e.id === r.dataelement_uid);
    const coc = de?.cocs.find(c => c.id === r.coc_uid);
    const aoc = ds?.aocs.find(c => c.id === r.aoc_uid);
    if (ds) {
      if (!de) issues.push('Élément de données absent du dataset dans DHIS2.');
      else if (!coc) issues.push('Combinaison de catégories étrangère à cet élément.');
      if (!aoc) issues.push('Combinaison d’attributs étrangère au dataset.');
    }
    if (r.active) {
      if (r.indicator_name && active.some(o => o !== r && o.indicator_name === r.indicator_name && overlaps(o, r)))
        issues.push('Indicateur CHT déjà utilisé par une autre ligne active sur la même période.');
      if (active.some(o => o !== r && targetKey(o) === targetKey(r) && overlaps(o, r)))
        issues.push('Cible DHIS2 déjà alimentée par une autre ligne active sur la même période.');
    }
    let status;
    if (!r.active) status = 'inactif';
    else if (issues.length) status = 'invalide';
    else if (r.valid_to && r.valid_to < today) status = 'termine';
    else if (!ds) status = 'non_verifie';
    else if (!r.indicator_name) status = 'incomplet';
    else status = 'valide';
    const l = r.labels || {};
    const names = {
      dataset: ds?.name || l.dataset_name || '', element: de?.name || l.data_element_name || '',
      coc: coc?.name || l.category_option_combo_name || '', aoc: aoc?.name || l.dataset_attribute_combo_name || ''
    };
    return {...r, status, issues, names};
  });
}

export function countStatuses(rows) {
  return Object.fromEntries(Object.keys(STATUSES).map(s => [s, rows.filter(r => r.status === s).length]));
}

// ---------- Saisie ----------

const bool = v => ['true', '1', '1.0', 'vrai', 'oui', 'yes', 'x'].includes(String(v ?? '').trim().toLowerCase());
const text = v => String(v ?? '').trim();

// Contrôle et normalise une ligne saisie (formulaire ou import). Lève une erreur lisible.
export function normalizeInput(input) {
  const r = {
    indicator_name: text(input.indicator_name).toLowerCase() || null,
    dataset_uid: text(input.dataset_uid), dataelement_uid: text(input.dataelement_uid),
    coc_uid: text(input.coc_uid), aoc_uid: text(input.aoc_uid),
    indicator_type: text(input.indicator_type) || null,
    active: typeof input.active === 'boolean' ? input.active : bool(input.active),
    valid_from: text(input.valid_from) || null, valid_to: text(input.valid_to) || null,
    note: text(input.note) || null, labels: input.labels && typeof input.labels === 'object' ? input.labels : {}
  };
  for (const [key, label] of [['dataset_uid', 'dataset'], ['dataelement_uid', 'élément de données'],
    ['coc_uid', 'combinaison de catégories'], ['aoc_uid', 'combinaison d’attributs']])
    if (!UID.test(r[key])) throw Error(`Identifiant DHIS2 invalide pour ${label} : « ${r[key] || 'vide'} ».`);
  if (r.indicator_name && !INDICATOR.test(r.indicator_name))
    throw Error(`Nom d’indicateur CHT invalide : « ${r.indicator_name} » (minuscules, chiffres et _).`);
  for (const key of ['valid_from', 'valid_to'])
    if (r[key] && (!DATE.test(r[key]) || Number.isNaN(Date.parse(r[key])))) throw Error('Date de validité invalide (AAAA-MM-JJ).');
  if (r.valid_from && r.valid_to && r.valid_to < r.valid_from) throw Error('La fin de validité précède son début.');
  if (r.indicator_type && r.indicator_type.length > 60) throw Error('Type d’indicateur trop long.');
  if (r.note && r.note.length > 500) throw Error('Note trop longue (500 caractères).');
  return r;
}

// ---------- Import CSV (export du fichier Google Sheets « DataElements Mapping ») ----------

export function parseCSV(raw) {
  const input = String(raw ?? '').replace(/^﻿/, '');
  const firstLine = input.split(/\r?\n/, 1)[0] || '';
  const sep = [',', ';', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const lines = rows.filter(r => r.some(v => v.trim() !== ''));
  if (!lines.length) return [];
  const headers = lines[0].map(h => h.trim().toLowerCase());
  return lines.slice(1).map((values, i) => ({
    _line: i + 2, ...Object.fromEntries(headers.map((h, j) => [h, (values[j] ?? '').trim()]))
  }));
}

// Convertit les enregistrements du fichier (en-têtes du Google Sheet) en lignes de correspondance.
export function rowsFromRecords(records) {
  const rows = [], errors = [];
  if (records.length > 5000) throw Error('Fichier trop volumineux (5 000 lignes au maximum).');
  // Dans DHIS2, la combinaison « default » a un identifiant unique : on le reprend des autres lignes du
  // fichier quand une ligne nomme « default » sans identifiant (cas des éléments ajoutés sans UID).
  const isDefault = name => String(name ?? '').trim().toLowerCase() === 'default';
  const defaultCoc = records.find(r => isDefault(r.category_option_combo_name) && UID.test(text(r.category_option_combo_uid)))
    ?.category_option_combo_uid?.trim();
  for (const rec of records) {
    try {
      const completed = !text(rec.category_option_combo_uid ?? rec.coc_uid) && isDefault(rec.category_option_combo_name) && defaultCoc;
      rows.push({...normalizeInput({
        indicator_name: rec.indicator_name, dataset_uid: rec.dataset_uid, dataelement_uid: rec.dataelement_uid,
        coc_uid: completed ? defaultCoc : (rec.category_option_combo_uid ?? rec.coc_uid),
        note: completed ? 'Identifiant de la combinaison « default » complété à l’import.' : undefined,
        aoc_uid: rec.dataset_attribute_option_combo_uid ?? rec.aoc_uid,
        indicator_type: rec.indicator_type, active: rec.active, valid_from: rec.valid_from, valid_to: rec.valid_to,
        labels: Object.fromEntries(['dataset_name', 'data_element_name', 'category_option_combo_name',
          'dataset_attribute_combo_name', 'aggregation_type', 'zero_is_significant']
          .filter(k => rec[k]).map(k => [k, String(rec[k]).slice(0, 240)]))
      }), _line: rec._line});
    } catch (e) {
      errors.push({line: rec._line, message: e.message});
    }
  }
  return {rows, errors};
}

const importKey = r => [targetKey(r), r.valid_from || ''].join('|');
const COMPARED = ['indicator_name', 'dataset_uid', 'indicator_type', 'active', 'valid_to'];

// Compare le fichier au registre : créations, mises à jour, inchangées. Les lignes absentes du fichier
// ne sont jamais supprimées ni désactivées par un import.
export function planImport(existing, incoming) {
  const byKey = new Map(existing.map(r => [importKey(r), r]));
  const seen = new Map(), plan = {create: [], update: [], unchanged: 0, errors: []};
  for (const r of incoming) {
    const key = importKey(r);
    if (seen.has(key)) {
      plan.errors.push({line: r._line, message: `Cible DHIS2 en double avec la ligne ${seen.get(key)}.`});
      continue;
    }
    seen.set(key, r._line);
    const old = byKey.get(key);
    if (!old) { plan.create.push(r); continue; }
    const changes = COMPARED.filter(k => (old[k] ?? null) !== (r[k] ?? null));
    if (changes.length) plan.update.push({id: old.id, row: r, changes});
    else plan.unchanged++;
  }
  return plan;
}

// ---------- Export (mêmes en-têtes que le Google Sheet, lisibles par les workflows OpenFn) ----------

export const EXPORT_HEADERS = ['dataset_name', 'dataset_uid', 'dataset_attribute_combo_name',
  'dataset_attribute_option_combo_uid', 'data_element_name', 'dataelement_uid', 'aggregation_type',
  'zero_is_significant', 'category_option_combo_name', 'indicator_name', 'category_option_combo_uid', 'active',
  'indicator_type', 'valid_from', 'valid_to', 'statut'];

export function indicatorCSV(validatedRows, metadata) {
  const datasets = new Map((metadata?.datasets || []).map(d => [d.id, d]));
  return csv([EXPORT_HEADERS, ...validatedRows.map(r => {
    const de = datasets.get(r.dataset_uid)?.elements.find(e => e.id === r.dataelement_uid);
    return [r.names.dataset, r.dataset_uid, r.names.aoc, r.aoc_uid, r.names.element, r.dataelement_uid,
      de?.aggregationType || r.labels?.aggregation_type || '', de ? de.zeroIsSignificant : (r.labels?.zero_is_significant || ''),
      r.names.coc, r.indicator_name || '', r.coc_uid, r.active, r.indicator_type || '', r.valid_from || '',
      r.valid_to || '', STATUSES[r.status]];
  })]);
}
