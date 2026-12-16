'use client';
import {useEffect,useMemo,useState} from 'react';
import {can} from '../lib/permissions.mjs';
import {WORKFLOWS,STATUSES} from '../lib/indicator-mappings.mjs';

const badge:Record<string,string>={valide:'aligned',invalide:'broken',incomplet:'name',non_verifie:'proposal',termine:'level',inactif:'ambiguous'};
const empty={id:'',indicator_name:'',dataset_uid:'',dataelement_uid:'',coc_uid:'',aoc_uid:'',indicator_type:'',active:true,valid_from:'',valid_to:'',note:''};

export default function IndicatorMappings({user}:any){
 const[workflow,setWorkflow]=useState('asc'),[data,setData]=useState<any>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState('');
 const[status,setStatus]=useState(''),[search,setSearch]=useState(''),[page,setPage]=useState(0),[edit,setEdit]=useState<any>(null),[newDataset,setNewDataset]=useState('');
 const[csvText,setCsvText]=useState(''),[csvName,setCsvName]=useState(''),[preview,setPreview]=useState<any>(null);
 const editor=can(user?.role,'edit');
 useEffect(()=>{const controller=new AbortController();setError('');setData(null);fetch('/api/indicators?workflow='+workflow,{signal:controller.signal}).then(async r=>{const s=await r.json();if(!r.ok)throw Error(s.error);setData(s);}).catch(e=>{if(e.name!=='AbortError')setError(e.message);});return()=>controller.abort();},[workflow]);
 useEffect(()=>setPage(0),[status,search,workflow]);
 async function send(payload:any,success='Modification enregistrée.'){setBusy(payload.action);setNotice('');try{const r=await fetch('/api/indicators',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workflow,...payload})}),s=await r.json();if(!r.ok)throw Error(s.error);setData(s);setNotice(success);return s;}catch(e){setNotice(e instanceof Error?e.message:'Opération impossible.');return null;}finally{setBusy('');}}
 const datasets=useMemo(()=>new Map((data?.metadata?.datasets||[]).map((d:any)=>[d.id,d])),[data]);
 const rows=useMemo(()=>(data?.rows||[]).filter((r:any)=>(!status||r.status===status)&&[r.indicator_name,r.dataelement_uid,r.coc_uid,r.dataset_uid,r.names.element,r.names.coc,r.names.dataset].join(' ').toLocaleLowerCase().includes(search.toLocaleLowerCase())),[data,status,search]);
 const pages=Math.max(1,Math.ceil(rows.length/30)),current=Math.min(page,pages-1);
 const ds:any=edit?datasets.get(edit.dataset_uid):null,de:any=ds?.elements.find((e:any)=>e.id===edit?.dataelement_uid);
 function readFile(file:File){setCsvName(file.name);setPreview(null);const reader=new FileReader();reader.onload=()=>setCsvText(String(reader.result||''));reader.readAsText(file,'utf-8');}
 async function previewImport(){const s=await send({action:'import',csv:csvText,apply:false},'Aperçu prêt : rien n’est encore enregistré.');if(s)setPreview(s.importResult);}
 async function applyImport(){const s=await send({action:'import',csv:csvText,apply:true},'Import enregistré.');if(s){setPreview(s.importResult);if(s.importResult?.applied){setCsvText('');setCsvName('');}}}
 async function save(){const row={...edit};if(!row.id)delete row.id;const ok=await send({action:'save',row});if(ok)setEdit(null);}
 const field=(key:string,value:any)=>setEdit((e:any)=>({...e,[key]:value}));
 const label=(list:any[],id:string)=>list?.find((x:any)=>x.id===id)?.name;

 return <section className="panel">
  <h2>Correspondance des indicateurs DHIS2</h2>
  <p>Chaque ligne relie un indicateur calculé dans CHT (<code>indicator_name</code>, colonne de la vue PostgreSQL lue par OpenFn) à une cible DHIS2 : dataset, élément de données et combinaisons de catégories et d’attributs. Ce registre remplace l’onglet « DataElements Mapping » des fichiers Google Sheets. Les lignes sont contrôlées avec les métadonnées lues dans DHIS2 ; rien n’est écrit dans DHIS2 depuis cette page.</p>
  <div className="form-grid">
   <label>Workflow OpenFn<select value={workflow} onChange={e=>setWorkflow(e.target.value)}>{WORKFLOWS.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
   <label>Statut<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">Tous</option>{Object.entries(STATUSES).map(([id,name])=><option key={id} value={id}>{name} ({data?.counts?.[id]??0})</option>)}</select></label>
   <label>Rechercher<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Indicateur, élément, identifiant"/></label>
  </div>
  {error&&<p role="alert" className="notice">{error}</p>}
  {notice&&<p role="status" className="notice">{notice}</p>}
  {data&&<>
   <p><b>{data.rows.length} lignes</b> · {Object.entries(STATUSES).filter(([id])=>data.counts[id]).map(([id,name])=>`${data.counts[id]} ${name.toLocaleLowerCase()}`).join(' · ')||'aucune ligne'}</p>
   <div className="detail-block"><h3>Métadonnées DHIS2</h3>
    <p>{data.metadata?`Lues le ${new Date(data.metadata.fetchedAt).toLocaleString('fr-FR',{timeZone:'Africa/Bamako'})} : ${data.metadata.datasets.length} dataset(s) suivi(s) sur ${data.metadata.catalog.length} dans DHIS2.`:'Pas encore lues : les lignes ne peuvent pas être vérifiées.'}{data.metadata?.missing?.length?` Introuvables dans DHIS2 : ${data.metadata.missing.join(', ')}.`:''}</p>
    {editor&&<div className="form-grid"><button className="button" disabled={!!busy} onClick={()=>send({action:'metadata'},'Métadonnées DHIS2 actualisées.')}>{busy==='metadata'?'Lecture de DHIS2…':'Actualiser depuis DHIS2'}</button>
     <label>Suivre un autre dataset<select value={newDataset} onChange={e=>setNewDataset(e.target.value)}><option value="">Choisir un dataset DHIS2…</option>{(data.metadata?.catalog||[]).filter((d:any)=>!datasets.has(d.id)).map((d:any)=><option key={d.id} value={d.id}>{d.name} ({d.periodType})</option>)}</select></label>
     <button className="button" disabled={!newDataset||!!busy} onClick={async()=>{if(await send({action:'metadata',addDataset:newDataset},'Dataset ajouté au suivi.'))setNewDataset('');}}>Ajouter au suivi</button></div>}
   </div>
   {editor&&<div className="detail-block"><h3>Importer un fichier</h3>
    <p>Exporter l’onglet « DataElements Mapping » du Google Sheet en CSV (mêmes en-têtes : <code>dataset_uid</code>, <code>dataelement_uid</code>, <code>category_option_combo_uid</code>, <code>dataset_attribute_option_combo_uid</code>, <code>indicator_name</code>, <code>active</code>…). Les lignes sont rapprochées par cible DHIS2 ; celles absentes du fichier ne sont ni supprimées ni désactivées. L’aperçu n’enregistre rien, et l’import est refusé en entier si une ligne est invalide.</p>
    <div className="form-grid"><label>Fichier CSV<input type="file" accept=".csv,text/csv" onChange={e=>{const f=e.target.files?.[0];if(f)readFile(f);}}/></label>
     <button className="button" disabled={!csvText||!!busy} onClick={previewImport}>Aperçu</button>
     <button className="button primary" disabled={!preview||preview.applied||preview.errorCount>0||!!busy} onClick={applyImport}>Enregistrer l’import</button></div>
    {preview&&<p>{csvName} : {preview.lines} lignes · {preview.create} à créer · {preview.update} à mettre à jour · {preview.unchanged} inchangées{preview.errorCount?` · ${preview.errorCount} erreur(s)`:''}{preview.applied?' — enregistré.':''}</p>}
    {preview?.errors?.length>0&&<details open><summary>Erreurs à corriger dans le fichier</summary>{preview.errors.map((e:any,i:number)=><p key={i}>Ligne {e.line} : {e.message}</p>)}</details>}
   </div>}
   <div className="form-grid">{editor&&<button className="button primary" onClick={()=>setEdit({...empty,dataset_uid:data.metadata?.datasets?.[0]?.id||''})}>Ajouter une correspondance</button>}<a className="button" href={`/api/indicators?workflow=${workflow}&format=csv`}>Télécharger le CSV</a></div>
   <div className="table-scroll"><table><thead><tr><th>Indicateur CHT</th><th>Élément de données DHIS2</th><th>Catégorie · Attribut</th><th>Dataset · Validité</th><th>Statut</th>{editor&&<th aria-label="Actions"/>}</tr></thead>
    <tbody>{rows.slice(current*30,(current+1)*30).map((r:any)=><tr key={r.id}>
     <td>{r.indicator_name?<code>{r.indicator_name}</code>:<span className="muted">—</span>}{r.indicator_type&&<small>{r.indicator_type}</small>}</td>
     <td>{r.names.element||'—'}<small><code>{r.dataelement_uid}</code></small></td>
     <td>{r.names.coc||r.coc_uid}<small>{r.names.aoc||r.aoc_uid}</small></td>
     <td>{r.names.dataset||r.dataset_uid}<small>{r.valid_from||r.valid_to?`${r.valid_from||'…'} → ${r.valid_to||'…'}`:'Sans limite'}</small></td>
     <td><span className={'badge '+(badge[r.status]||'')}>{(STATUSES as any)[r.status]}</span>{r.issues.map((i:string)=><small key={i}>{i}</small>)}</td>
     {editor&&<td><button className="button" onClick={()=>setEdit({...empty,...r,indicator_name:r.indicator_name||'',indicator_type:r.indicator_type||'',valid_from:r.valid_from||'',valid_to:r.valid_to||'',note:r.note||''})}>Modifier</button>
      <button className="button" disabled={!!busy} onClick={()=>send({action:'active',id:r.id,active:!r.active})}>{r.active?'Désactiver':'Réactiver'}</button></td>}
    </tr>)}</tbody></table></div>
   {!rows.length&&<p>Aucune correspondance pour ces filtres.</p>}
   <div className="panel-footer"><span>{rows.length} lignes affichables. Historique des modifications dans « Historique ».</span><div className="pagination"><button disabled={!current} onClick={()=>setPage(p=>p-1)}>Précédent</button><span>{current+1} / {pages}</span><button disabled={current+1>=pages} onClick={()=>setPage(p=>p+1)}>Suivant</button></div></div>
  </>}
  {!data&&!error&&<p>Chargement…</p>}
  {edit&&<div className="modal-overlay"><section className="modal" style={{maxHeight:'92vh',overflowY:'auto'}}><div className="drawer-header"><h2>{edit.id?'Modifier la correspondance':'Nouvelle correspondance'}</h2><button className="button" onClick={()=>setEdit(null)}>Fermer</button></div>
   <label className="field">Indicateur CHT (<code>indicator_name</code>)<input value={edit.indicator_name} onChange={e=>field('indicator_name',e.target.value)} placeholder="ex. total_talk_activity_oca (vide : élément pas encore alimenté)"/></label>
   <label className="field">Dataset DHIS2{datasets.size?<select value={edit.dataset_uid} onChange={e=>setEdit((x:any)=>({...x,dataset_uid:e.target.value,dataelement_uid:'',coc_uid:'',aoc_uid:''}))}><option value="">Choisir…</option>{[...datasets.values()].map((d:any)=><option key={d.id} value={d.id}>{d.name}</option>)}</select>:<input value={edit.dataset_uid} onChange={e=>field('dataset_uid',e.target.value)} placeholder="UID du dataset"/>}</label>
   <label className="field">Élément de données{ds?<select value={edit.dataelement_uid} onChange={e=>setEdit((x:any)=>({...x,dataelement_uid:e.target.value,coc_uid:''}))}><option value="">Choisir…</option>{ds.elements.map((d:any)=><option key={d.id} value={d.id}>{d.name}</option>)}</select>:<input value={edit.dataelement_uid} onChange={e=>field('dataelement_uid',e.target.value)} placeholder="UID de l’élément"/>}</label>
   <label className="field">Combinaison de catégories{de?<select value={edit.coc_uid} onChange={e=>field('coc_uid',e.target.value)}><option value="">Choisir…</option>{de.cocs.map((c:any)=><option key={c.id} value={c.id}>{c.name}</option>)}</select>:<input value={edit.coc_uid} onChange={e=>field('coc_uid',e.target.value)} placeholder="UID de la combinaison"/>}</label>
   <label className="field">Combinaison d’attributs{ds?<select value={edit.aoc_uid} onChange={e=>field('aoc_uid',e.target.value)}><option value="">Choisir…</option>{ds.aocs.map((c:any)=><option key={c.id} value={c.id}>{c.name}</option>)}</select>:<input value={edit.aoc_uid} onChange={e=>field('aoc_uid',e.target.value)} placeholder="UID de l’attribut (souvent default)"/>}</label>
   {de&&<p className="muted">{de.valueType} · agrégation {de.aggregationType} · {de.categoryCombo}{edit.coc_uid&&` · ${label(de.cocs,edit.coc_uid)}`}</p>}
   <div className="form-grid"><label>Type d’indicateur<input value={edit.indicator_type} onChange={e=>field('indicator_type',e.target.value)} placeholder="facultatif"/></label>
    <label>Valide à partir du<input type="date" value={edit.valid_from} onChange={e=>field('valid_from',e.target.value)}/></label>
    <label>Jusqu’au<input type="date" value={edit.valid_to} onChange={e=>field('valid_to',e.target.value)}/></label></div>
   <label className="check-label"><input type="checkbox" checked={edit.active} onChange={e=>field('active',e.target.checked)}/>Active</label>
   <label className="field">Note<input value={edit.note} onChange={e=>field('note',e.target.value)} maxLength={500}/></label>
   <div className="modal-footer"><button className="button" onClick={()=>setEdit(null)}>Annuler</button><button className="button primary" disabled={!!busy} onClick={save}>Enregistrer</button></div>
  </section></div>}
 </section>;
}
