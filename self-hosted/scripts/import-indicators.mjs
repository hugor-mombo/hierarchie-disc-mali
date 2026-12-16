// Import exploitant d'un CSV de correspondance des indicateurs (export du Google Sheet « DataElements Mapping »).
// Usage : node scripts/import-indicators.mjs <workflow asc|superviseur|sebac> <fichier.csv> [--appliquer]
// Sans --appliquer : aperçu seulement. Ne lit ni n'écrit DHIS2 ; lancer ensuite « Actualiser depuis DHIS2 » dans l'écran.
import {readFile} from 'node:fs/promises';
import {pool} from '../lib/database.mjs';
import {importIndicators} from '../lib/indicator-store.mjs';
const [workflow,file,flag]=process.argv.slice(2);
if(!workflow||!file)throw Error('Usage : node scripts/import-indicators.mjs <workflow> <fichier.csv> [--appliquer]');
try{console.log(JSON.stringify(await importIndicators(workflow,await readFile(file,'utf8'),flag==='--appliquer','operator-import'),null,1));}
finally{await pool().end();}
