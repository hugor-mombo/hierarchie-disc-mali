// Registre des correspondances d'indicateurs : lecture, saisie, import, métadonnées DHIS2.
// Aucune écriture dans DHIS2 : les métadonnées sont seulement lues.
import {query, transaction, audit} from './database.mjs';
import {getRecord, putRecord} from './state.mjs';
import {remoteJSON, sourceURL} from './sources.mjs';
import {DATASET_FIELDS, UID, isWorkflow, normalizeDataset, normalizeInput, validateMappings, countStatuses,
  parseCSV, rowsFromRecords, planImport} from './indicator-mappings.mjs';

const LOCK = "SELECT pg_advisory_xact_lock(hashtext('hierarchie:indicators'))";
const COLUMNS = `id, workflow, indicator_name, dataset_uid, dataelement_uid, coc_uid, aoc_uid, indicator_type, active,
 to_char(valid_from, 'YYYY-MM-DD') AS valid_from, to_char(valid_to, 'YYYY-MM-DD') AS valid_to, labels, note,
 updated_at, updated_by`;

function assertWorkflow(workflow) {
  if (!isWorkflow(workflow)) throw Error('Workflow inconnu.');
}

export async function readIndicators(workflow) {
  assertWorkflow(workflow);
  const [rows, metadata, tracked] = await Promise.all([
    query(`SELECT ${COLUMNS} FROM indicator_mappings WHERE workflow=$1 ORDER BY indicator_name NULLS LAST, id`, [workflow]),
    getRecord('indicator-metadata'),
    getRecord('indicator-datasets')
  ]);
  const validated = validateMappings(rows.rows, metadata);
  return {workflow, rows: validated, counts: countStatuses(validated), metadata, tracked: tracked || []};
}

// Datasets à lire dans DHIS2 : ceux des correspondances + ceux ajoutés à la main.
async function trackedDatasets(c) {
  const used = (await c.query('SELECT DISTINCT dataset_uid FROM indicator_mappings')).rows.map(r => r.dataset_uid);
  const extra = (await c.query("SELECT value FROM app_records WHERE key='indicator-datasets'")).rows[0]?.value || [];
  return [...new Set([...used, ...extra])].filter(id => UID.test(id)).sort();
}

export async function fetchIndicatorMetadata(env, datasetIds, fetcher = fetch) {
  if (!env.DHIS_USER || !env.DHIS_PASSWORD) throw Error('Accès DHIS2 non configuré sur le serveur.');
  const base = sourceURL(env, 'dhis') + '/api/';
  const get = path => remoteJSON(base + path, env.DHIS_USER, env.DHIS_PASSWORD, fetcher);
  const catalog = await get('dataSets.json?fields=id,name,periodType&paging=false');
  if (!Array.isArray(catalog.dataSets)) throw Error('Liste des datasets DHIS2 incomplète, métadonnées non remplacées.');
  const datasets = [];
  for (let i = 0; i < datasetIds.length; i += 20) {
    const ids = datasetIds.slice(i, i + 20);
    const q = new URLSearchParams({filter: `id:in:[${ids.join(',')}]`, fields: DATASET_FIELDS, paging: 'false'});
    const data = await get('dataSets.json?' + q);
    if (!Array.isArray(data.dataSets)) throw Error('Réponse DHIS2 incomplète, métadonnées non remplacées.');
    datasets.push(...data.dataSets.map(normalizeDataset));
  }
  return {
    fetchedAt: new Date().toISOString(),
    catalog: catalog.dataSets.filter(d => d?.id && UID.test(d.id))
      .map(d => ({id: d.id, name: d.name || d.id, periodType: d.periodType || ''}))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    datasets: datasets.sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    missing: datasetIds.filter(id => !datasets.some(d => d.id === id))
  };
}

export async function refreshIndicatorMetadata(env, actor, addDataset, fetcher = fetch) {
  if (addDataset !== undefined && !UID.test(String(addDataset))) throw Error('Identifiant de dataset invalide.');
  // Lecture des identifiants hors transaction : la lecture DHIS2 peut être longue.
  let ids = await transaction(async c => trackedDatasets(c));
  if (addDataset) ids = [...new Set([...ids, addDataset])].sort();
  const metadata = await fetchIndicatorMetadata(env, ids, fetcher);
  if (addDataset && metadata.missing.includes(addDataset)) throw Error('Dataset introuvable dans DHIS2.');
  await transaction(async c => {
    await c.query(LOCK);
    if (addDataset) {
      const extra = (await c.query("SELECT value FROM app_records WHERE key='indicator-datasets'")).rows[0]?.value || [];
      await putRecord('indicator-datasets', [...new Set([...extra, addDataset])].sort(), c);
    }
    await putRecord('indicator-metadata', metadata, c);
    await audit(c, actor, 'indicator-metadata', {datasets: metadata.datasets.length, missing: metadata.missing, added: addDataset || null});
  });
  return metadata;
}

export async function saveIndicator(workflow, input, actor) {
  assertWorkflow(workflow);
  const r = normalizeInput(input);
  await transaction(async c => {
    await c.query(LOCK);
    const values = [r.indicator_name, r.dataset_uid, r.dataelement_uid, r.coc_uid, r.aoc_uid, r.indicator_type,
      r.active, r.valid_from, r.valid_to, JSON.stringify(r.labels), r.note, actor];
    if (input.id !== undefined && input.id !== null && input.id !== '') {
      const id = Number(input.id);
      if (!Number.isSafeInteger(id)) throw Error('Identifiant de ligne invalide.');
      const before = (await c.query(`SELECT ${COLUMNS} FROM indicator_mappings WHERE id=$1 AND workflow=$2 FOR UPDATE`, [id, workflow])).rows[0];
      if (!before) throw Error('Ligne introuvable.');
      await c.query(`UPDATE indicator_mappings SET indicator_name=$1, dataset_uid=$2, dataelement_uid=$3, coc_uid=$4,
        aoc_uid=$5, indicator_type=$6, active=$7, valid_from=$8, valid_to=$9, labels=labels||$10::jsonb, note=$11,
        updated_by=$12, updated_at=now() WHERE id=$13`, [...values, id]);
      await audit(c, actor, 'indicator-update', {workflow, id, before: summary(before), after: summary(r)});
    } else {
      const created = await c.query(`INSERT INTO indicator_mappings(indicator_name, dataset_uid, dataelement_uid, coc_uid,
        aoc_uid, indicator_type, active, valid_from, valid_to, labels, note, updated_by, workflow)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [...values, workflow]);
      await audit(c, actor, 'indicator-create', {workflow, id: created.rows[0].id, after: summary(r)});
    }
  });
}

export async function setIndicatorActive(workflow, id, active, actor) {
  assertWorkflow(workflow);
  if (!Number.isSafeInteger(id) || typeof active !== 'boolean') throw Error('Demande invalide.');
  await transaction(async c => {
    await c.query(LOCK);
    const r = await c.query('UPDATE indicator_mappings SET active=$1, updated_by=$2, updated_at=now() WHERE id=$3 AND workflow=$4',
      [active, actor, id, workflow]);
    if (!r.rowCount) throw Error('Ligne introuvable.');
    await audit(c, actor, active ? 'indicator-activate' : 'indicator-deactivate', {workflow, id});
  });
}

// Import d'un CSV : `apply=false` renvoie seulement le plan (aperçu), `apply=true` l'enregistre.
// Refusé en entier si une ligne est invalide : rien n'est écrit partiellement.
export async function importIndicators(workflow, csvText, apply, actor) {
  assertWorkflow(workflow);
  if (typeof csvText !== 'string' || !csvText.trim() || csvText.length > 3_000_000) throw Error('Fichier CSV vide ou trop volumineux.');
  const {rows, errors} = rowsFromRecords(parseCSV(csvText));
  if (!rows.length && !errors.length) throw Error('Aucune ligne dans le fichier.');
  return transaction(async c => {
    await c.query(LOCK);
    const existing = (await c.query(`SELECT ${COLUMNS} FROM indicator_mappings WHERE workflow=$1`, [workflow])).rows;
    const plan = planImport(existing, rows);
    plan.errors.unshift(...errors);
    const result = {
      lines: rows.length + errors.length, create: plan.create.length, update: plan.update.length,
      unchanged: plan.unchanged, errors: plan.errors.slice(0, 50), errorCount: plan.errors.length,
      updates: plan.update.slice(0, 50).map(u => ({id: u.id, line: u.row._line, changes: u.changes})), applied: false
    };
    if (!apply || plan.errors.length) return result;
    for (const r of plan.create)
      await c.query(`INSERT INTO indicator_mappings(workflow, indicator_name, dataset_uid, dataelement_uid, coc_uid, aoc_uid,
        indicator_type, active, valid_from, valid_to, labels, updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [workflow, r.indicator_name, r.dataset_uid, r.dataelement_uid, r.coc_uid, r.aoc_uid, r.indicator_type, r.active,
          r.valid_from, r.valid_to, JSON.stringify(r.labels), actor]);
    for (const u of plan.update)
      await c.query(`UPDATE indicator_mappings SET indicator_name=$1, dataset_uid=$2, indicator_type=$3, active=$4,
        valid_to=$5, labels=labels||$6::jsonb, updated_by=$7, updated_at=now() WHERE id=$8`,
        [u.row.indicator_name, u.row.dataset_uid, u.row.indicator_type, u.row.active, u.row.valid_to,
          JSON.stringify(u.row.labels), actor, u.id]);
    await audit(c, actor, 'indicator-import', {workflow, create: plan.create.length, update: plan.update.length, unchanged: plan.unchanged});
    return {...result, applied: true};
  });
}

function summary(r) {
  return Object.fromEntries(['indicator_name', 'dataset_uid', 'dataelement_uid', 'coc_uid', 'aoc_uid', 'indicator_type',
    'active', 'valid_from', 'valid_to'].map(k => [k, r[k] ?? null]));
}
