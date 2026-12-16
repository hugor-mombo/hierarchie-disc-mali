import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDataset, validateMappings, countStatuses, normalizeInput, parseCSV, rowsFromRecords, planImport,
  indicatorCSV, EXPORT_HEADERS} from '../lib/indicator-mappings.mjs';
import {fetchIndicatorMetadata} from '../lib/indicator-store.mjs';

// Identifiants DHIS2 fictifs (11 caractères, commençant par une lettre).
const DS = 'dsAAAAAAAA1', DE1 = 'deAAAAAAAA1', DE2 = 'deAAAAAAAA2', DE3 = 'deAAAAAAAA3';
const DEF = 'cocDEFAULT1', MALE = 'cocMALEXXX1', FEMALE = 'cocFEMALEX1', AOC = 'aocDEFAULT1';
const rawDataset = {
  id: DS, name: 'Intégration ASC', periodType: 'Monthly',
  categoryCombo: {id: 'ccATTRxxxx1', name: 'default', categoryOptionCombos: [{id: AOC, name: 'default'}]},
  dataSetElements: [
    {dataElement: {id: DE1, name: 'Causeries', valueType: 'NUMBER', aggregationType: 'SUM',
      categoryCombo: {id: 'ccDEFAULTx1', name: 'default', categoryOptionCombos: [{id: DEF, name: 'default'}]}}},
    {dataElement: {id: DE2, name: 'MAS 1-5 ans', valueType: 'NUMBER', aggregationType: 'SUM',
      categoryCombo: {id: 'ccDEFAULTx1', name: 'default', categoryOptionCombos: [{id: DEF, name: 'default'}]}},
     // surcharge au niveau du dataset : ventilation par sexe
     categoryCombo: {id: 'ccSEXExxxx1', name: 'Sexe', categoryOptionCombos: [{id: MALE, name: 'Masculin'}, {id: FEMALE, name: 'Féminin'}]}}
  ]
};
const metadata = {fetchedAt: '2026-12-16T10:00:00Z', catalog: [], datasets: [normalizeDataset(rawDataset)]};
const row = (over = {}) => ({id: Math.random(), indicator_name: 'talks', dataset_uid: DS, dataelement_uid: DE1, coc_uid: DEF,
  aoc_uid: AOC, active: true, valid_from: null, valid_to: null, labels: {}, ...over});

test('métadonnées : combinaison de catégories surchargée par le dataset, éléments triés', () => {
  const ds = metadata.datasets[0];
  assert.deepEqual(ds.elements.map(e => e.id), [DE1, DE2]);
  assert.deepEqual(ds.elements.find(e => e.id === DE2).cocs.map(c => c.id).sort(), [FEMALE, MALE].sort());
  assert.deepEqual(ds.aocs.map(c => c.id), [AOC]);
  assert.throws(() => normalizeDataset({id: 'bad'}));
});

test('validation : cibles DHIS2 contrôlées, doublons actifs, statuts', () => {
  const rows = validateMappings([
    row({id: 1}),
    row({id: 2, indicator_name: 'mas_m', dataelement_uid: DE2, coc_uid: MALE}),
    row({id: 3, indicator_name: 'mas_wrong', dataelement_uid: DE2, coc_uid: DEF}),          // COC étrangère
    row({id: 4, indicator_name: 'ghost', dataelement_uid: DE3}),                             // élément absent
    row({id: 5, indicator_name: null, dataelement_uid: DE2, coc_uid: FEMALE}),               // incomplet
    row({id: 6, indicator_name: 'talks', dataelement_uid: DE2, coc_uid: FEMALE, active: false}), // inactif, pas de conflit
    row({id: 7, indicator_name: 'other', dataset_uid: 'dsUNKNOWNx1', dataelement_uid: DE3, coc_uid: MALE}), // non vérifié
    row({id: 8, indicator_name: 'old', dataelement_uid: DE2, coc_uid: MALE, valid_to: '2025-12-31'})
  ], metadata, '2026-12-16');
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.equal(by[1].status, 'valide');
  assert.equal(by[1].names.element, 'Causeries');
  assert.equal(by[3].status, 'invalide');
  assert.equal(by[4].status, 'invalide');
  assert.equal(by[5].status, 'incomplet');
  assert.equal(by[6].status, 'inactif');
  assert.equal(by[7].status, 'non_verifie');
  // Même cible que la ligne 1 sur la même période : les deux deviennent invalides.
  assert.equal(validateMappings([row({id: 1}), row({id: 9, indicator_name: 'twin'})], metadata)[1].status, 'invalide');
  // La ligne 8 et la ligne 2 visent la même cible mais leurs périodes se chevauchent (2 sans limite) : invalides.
  assert.equal(by[2].status, 'invalide');
  assert.equal(by[8].status, 'invalide');
  const counts = countStatuses(rows);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), rows.length);
});

test('validation : périodes de validité successives autorisées, terminée signalée', () => {
  const rows = validateMappings([
    row({id: 1, valid_to: '2025-12-31'}),
    row({id: 2, indicator_name: 'talks_v2', valid_from: '2026-01-01'})
  ], metadata, '2026-12-16');
  assert.deepEqual(rows.map(r => r.status), ['termine', 'valide']);
  assert.equal(validateMappings([row({id: 1, active: false})], null)[0].status, 'inactif');
  assert.equal(validateMappings([row({id: 1})], null)[0].status, 'non_verifie');
});

test('saisie : identifiants DHIS2, nom d’indicateur et dates contrôlés', () => {
  const base = {dataset_uid: DS, dataelement_uid: DE1, coc_uid: DEF, aoc_uid: AOC};
  assert.equal(normalizeInput({...base, indicator_name: ' Total_Talks ', active: 'TRUE'}).indicator_name, 'total_talks');
  assert.equal(normalizeInput({...base, active: '1.0'}).active, true);
  assert.equal(normalizeInput({...base, indicator_name: ''}).indicator_name, null);
  assert.throws(() => normalizeInput({...base, dataelement_uid: 'x'}), /élément de données/);
  assert.throws(() => normalizeInput({...base, indicator_name: 'drop table;'}), /indicateur CHT invalide/);
  assert.throws(() => normalizeInput({...base, valid_from: '2026-13-01'}), /Date/);
  assert.throws(() => normalizeInput({...base, valid_from: '2026-02-01', valid_to: '2026-01-01'}), /précède/);
});

test('CSV : export Google Sheets (BOM, guillemets, virgules et points-virgules)', () => {
  const sheet = '﻿dataset_name,dataset_uid,dataset_attribute_option_combo_uid,data_element_name,dataelement_uid,' +
    'category_option_combo_name,indicator_name,category_option_combo_uid,active\r\n' +
    `"Intégration, ASC",${DS},${AOC},"Causeries ""DISC""",${DE1},default,total_talks,${DEF},TRUE\r\n` +
    `Intégration ASC,${DS},${AOC},MAS,${DE2},Masculin,,${MALE},FALSE\r\n\r\n`;
  const records = parseCSV(sheet);
  assert.equal(records.length, 2);
  assert.equal(records[0].dataset_name, 'Intégration, ASC');
  assert.equal(records[0].data_element_name, 'Causeries "DISC"');
  assert.equal(records[0]._line, 2);
  const {rows, errors} = rowsFromRecords(records);
  assert.equal(errors.length, 0);
  assert.equal(rows[0].indicator_name, 'total_talks');
  assert.equal(rows[0].labels.data_element_name, 'Causeries "DISC"');
  assert.equal(rows[1].active, false);
  assert.equal(rows[1].indicator_name, null);
  assert.equal(parseCSV(`a;b\n1;"x;y"`)[0].b, 'x;y');
  const bad = rowsFromRecords(parseCSV(`dataset_uid,dataelement_uid,category_option_combo_uid,dataset_attribute_option_combo_uid\n${DS},oops,${DEF},${AOC}`));
  assert.equal(bad.errors[0].line, 2);
});

test('import : créations, mises à jour, inchangées, doublons du fichier ; jamais de suppression', () => {
  const existing = [row({id: 10}), row({id: 11, indicator_name: 'mas_m', dataelement_uid: DE2, coc_uid: MALE}),
    row({id: 12, indicator_name: 'kept', dataelement_uid: DE2, coc_uid: FEMALE})];
  const incoming = [
    {...row({indicator_name: 'talks'}), _line: 2},                                  // inchangée
    {...row({indicator_name: 'mas_male', dataelement_uid: DE2, coc_uid: MALE}), _line: 3}, // mise à jour
    {...row({indicator_name: 'new', dataelement_uid: DE3}), _line: 4},              // création
    {...row({indicator_name: 'dup', dataelement_uid: DE3}), _line: 5}               // doublon de la ligne 4
  ];
  const plan = planImport(existing, incoming);
  assert.equal(plan.unchanged, 1);
  assert.deepEqual(plan.update.map(u => [u.id, u.changes]), [[11, ['indicator_name']]]);
  assert.equal(plan.create.length, 1);
  assert.match(plan.errors[0].message, /ligne 4/);
});

test('export CSV : en-têtes du Google Sheet conservés pour OpenFn, formules neutralisées', () => {
  const rows = validateMappings([row({id: 1}), row({id: 2, dataset_uid: 'dsUNKNOWNx2', dataelement_uid: DE3, labels: {dataset_name: '=HYPERLINK()'}})], metadata);
  const out = indicatorCSV(rows, metadata).replace(/^﻿/, '').split('\r\n');
  assert.equal(out[0], EXPORT_HEADERS.map(h => `"${h}"`).join(','));
  assert.ok(out[1].startsWith('"Intégration ASC"') && out[1].includes('"talks"'));
  assert.ok(out[2].startsWith('"\'=HYPERLINK()"'));
});

test('lecture DHIS2 : catalogue puis détails par lots, aucune écriture, identifiants ignorés si invalides', async () => {
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    const body = url.includes('filter=')
      ? {dataSets: [rawDataset]}
      : {dataSets: [{id: DS, name: 'Intégration ASC', periodType: 'Monthly'}, {id: 'bad', name: 'x'}]};
    return {ok: true, json: async () => body};
  };
  const env = {DHIS_USER: 'u', DHIS_PASSWORD: 'p', DHIS_URL: 'https://dhis.example/dhis'};
  const meta = await fetchIndicatorMetadata(env, [DS, 'dsMISSINGx1'], fetcher);
  assert.equal(meta.catalog.length, 1);
  assert.equal(meta.datasets[0].elements.length, 2);
  assert.deepEqual(meta.missing, ['dsMISSINGx1']);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(u => u.startsWith('https://dhis.example/dhis/api/dataSets.json')));
  await assert.rejects(fetchIndicatorMetadata({}, [DS], fetcher), /non configuré/);
});

test('import : identifiant de la combinaison « default » complété depuis les autres lignes, jamais inventé', () => {
  const head = 'dataset_uid,dataelement_uid,category_option_combo_name,category_option_combo_uid,dataset_attribute_option_combo_uid,indicator_name,active\n';
  const ok = rowsFromRecords(parseCSV(head + `${DS},${DE1},default,${DEF},${AOC},talks,TRUE\n${DS},${DE2},default,,${AOC},,TRUE\n`));
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.rows[1].coc_uid, DEF);
  assert.match(ok.rows[1].note, /complété/);
  const alone = rowsFromRecords(parseCSV(head + `${DS},${DE2},default,,${AOC},,TRUE\n${DS},${DE1},Masculin,,${AOC},x,TRUE\n`));
  assert.equal(alone.errors.length, 2); // aucune ligne « default » avec identifiant ; « Masculin » jamais complété
});
