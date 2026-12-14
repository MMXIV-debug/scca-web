// Operación externa al servidor: no se detiene el monitor al caer el panel.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Client } = require('pg');
const root = path.resolve(__dirname, '..');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
async function bin(nombre) {
  if (process.env.PG_BIN) return path.join(process.env.PG_BIN, nombre + (process.platform === 'win32' ? '.exe' : ''));
  if (process.platform !== 'win32') return nombre;
  const base = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL');
  for (const version of (await fs.readdir(base)).sort((a,b) => Number(b)-Number(a))) {
    const file = path.join(base,version,'bin',nombre+'.exe');
    if (await fs.stat(file).catch(() => null)) return file;
  }
  throw Error('Instala las herramientas PostgreSQL o configura PG_BIN.');
}
function conexion(url) {
  const u = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(u.protocol)) throw Error('Dirección PostgreSQL inválida.');
  return { ...process.env, PGHOST:u.hostname.replace(/^\[|\]$/g,''), PGPORT:u.port||'5432',
    PGUSER:decodeURIComponent(u.username), PGPASSWORD:decodeURIComponent(u.password),
    PGDATABASE:decodeURIComponent(u.pathname.slice(1)), PGSSLMODE:u.searchParams.get('sslmode')||'prefer', PGCONNECT_TIMEOUT:'10' };
}
async function ejecutar(nombre,args,url) {
  const exe = await bin(nombre);
  await new Promise((resolve,reject) => {
    const p = spawn(exe,args,{env:conexion(url),windowsHide:true,stdio:['ignore','ignore','pipe']});
    // stderr puede contener datos privados. El diagnóstico queda limitado al código de salida.
    p.stderr.resume();
    p.on('error',()=>reject(Error(`No se pudo ejecutar ${nombre}.`)));
    p.on('close',code=>code===0?resolve():reject(Error(`${nombre} terminó con código ${code}.`)));
  });
}
async function archivos(dir,prefix='') {
  const result=[];
  for (const e of await fs.readdir(path.join(dir,prefix),{withFileTypes:true})) {
    if (e.name==='.lock' || e.name.startsWith('.registro-')) throw Error('Hay una operación ML en curso; reintenta el respaldo.');
    if (e.isSymbolicLink()) throw Error('No se respaldan enlaces de modelos.');
    const rel=path.posix.join(prefix,e.name);
    if (e.isDirectory()) result.push(...await archivos(dir,rel));
    else if(e.isFile()) result.push(rel);
  }
  return result.sort();
}
async function huellas(dir) {
  const result={};
  for(const f of await archivos(dir)) result[f]=hash(await fs.readFile(path.join(dir,f)));
  return result;
}
async function respaldo() {
  if(!process.env.DATABASE_URL) throw Error('Falta DATABASE_URL.');
  const base=path.resolve(process.env.SCCA_BACKUP_DIR || path.join(root,'backups'));
  await fs.mkdir(base,{recursive:true});
  const id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8);
  const stage=path.join(base,'.incompleto-'+id),target=path.join(base,id);
  await fs.mkdir(stage);
  const fuentes={registro:path.resolve(process.env.ML_REGISTRO_DIR||path.join(root,'ml_engine','registro_modelos_demo')),
    legados:path.join(root,'ml_engine','modelos_guardados')};
  const inicio=new Date().toISOString(),snapshot={};
  for(const [nombre,dir]of Object.entries(fuentes)) {
    snapshot[nombre]=await huellas(dir);
    if(!Object.keys(snapshot[nombre]).length) throw Error('No hay modelos para respaldar.');
    await fs.cp(dir,path.join(stage,'modelos',nombre),{recursive:true,errorOnExist:true,force:false});
  }
  await ejecutar('pg_dump',['--format=custom','--no-owner','--no-acl','--file',path.join(stage,'postgres.dump')],process.env.DATABASE_URL);
  for(const [nombre,dir]of Object.entries(fuentes)) {
    const despues=await huellas(dir),copia=await huellas(path.join(stage,'modelos',nombre));
    if(JSON.stringify(snapshot[nombre])!==JSON.stringify(despues)||JSON.stringify(snapshot[nombre])!==JSON.stringify(copia))
      throw Error('El registro ML cambió durante el respaldo; el intento no se publica como válido.');
  }
  const manifest={formato:1,inicio,fin:new Date().toISOString(),sha256:await huellas(stage)};
  await fs.writeFile(path.join(stage,'manifest.json'),JSON.stringify(manifest,null,2));
  // Windows puede retener brevemente el dump durante el análisis del antivirus.
  for(let intento=0;;intento++) {
    try {await fs.rename(stage,target);break;}
    catch(e){if(intento>=5||!['EPERM','EBUSY','EACCES'].includes(e.code))throw e;
      await new Promise(resolve=>setTimeout(resolve,1000));}
  }
  return {estado:'respaldo_completo',directorio:target,inicio,fin:manifest.fin};
}
async function restaurar(dir) {
  const url=process.env.RESTORE_DATABASE_URL;
  if(!url) throw Error('Define RESTORE_DATABASE_URL para una base nueva local scca_restore_*.');
  const u=new URL(url),db=decodeURIComponent(u.pathname.slice(1));
  if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||!/^scca_restore_[a-z0-9_]+$/.test(db))
    throw Error('La restauración exige una base nueva local scca_restore_*; nunca usa DATABASE_URL.');
  const start=Date.now(),manifest=JSON.parse(await fs.readFile(path.join(dir,'manifest.json'),'utf8'));
  if(manifest.formato!==1) throw Error('Formato de respaldo incompatible.');
  const actual=await huellas(dir);delete actual['manifest.json'];
  if(JSON.stringify(manifest.sha256)!==JSON.stringify(actual))throw Error('El respaldo no supera la verificación SHA-256.');
  const modelDir=path.resolve(process.env.RESTORE_MODELOS_DIR||path.join(root,'tmp','restauraciones',db));
  if(await fs.stat(modelDir).catch(()=>null))throw Error('El directorio destino de modelos ya existe. Usa uno nuevo.');
  const admin=new URL(url);admin.pathname='/postgres';
  const client=new Client({connectionString:admin.href,connectionTimeoutMillis:5000});
  await client.connect();
  try {await client.query(`CREATE DATABASE "${db}"`);}finally{await client.end();}
  await ejecutar('pg_restore',['--exit-on-error','--no-owner','--no-acl','--dbname',db,path.resolve(dir,'postgres.dump')],url);
  await fs.mkdir(path.dirname(modelDir),{recursive:true});
  await fs.cp(path.join(dir,'modelos'),modelDir,{recursive:true,errorOnExist:true,force:false});
  const expectedModels=Object.fromEntries(Object.entries(manifest.sha256)
    .filter(([name])=>name.startsWith('modelos/')).map(([name,value])=>[name.slice(8),value]));
  if(JSON.stringify(await huellas(modelDir))!==JSON.stringify(expectedModels))
    throw Error('Los modelos recuperados no coinciden con el respaldo.');
  const check=new Client({connectionString:url,connectionTimeoutMillis:5000});
  let tablas;
  try {await check.connect();tablas=(await check.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n;}
  finally{await check.end();}
  if(!tablas)throw Error('El respaldo no recuperó tablas públicas.');
  const segundos=(Date.now()-start)/1000;
  const evidence={estado:'restaurado',base:db,modelos:modelDir,tablas,segundos,cumple_4h:segundos<=14400,
    perdida_maxima_24h:Date.now()-new Date(manifest.inicio).getTime()<=86400000};
  await fs.writeFile(path.join(modelDir,'resultado-restauracion.json'),JSON.stringify(evidence,null,2));
  return evidence;
}
async function monitor() {
  const archivo=path.resolve(process.env.SCCA_MONITOR_FILE||path.join(root,'logs','operacion','disponibilidad.jsonl'));
  const url=process.env.SCCA_HEALTH_URL||`http://127.0.0.1:${process.env.PORT||3000}/api/salud`;
  const inicio=Date.now();let disponible=false,status=null;
  try {const r=await fetch(url,{signal:AbortSignal.timeout(8000)});status=r.status;
    disponible=r.ok&&(await r.json()).estado==='disponible';}catch{}
  const sample={fecha:new Date(inicio).toISOString(),disponible,status,latencia_ms:Date.now()-inicio};
  await fs.mkdir(path.dirname(archivo),{recursive:true});await fs.appendFile(archivo,JSON.stringify(sample)+'\n');
  return sample;
}
async function disponibilidad(mes) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes||''))throw Error('Indica un mes YYYY-MM (UTC).');
  const archivo=path.resolve(process.env.SCCA_MONITOR_FILE||path.join(root,'logs','operacion','disponibilidad.jsonl'));
  const rows=(await fs.readFile(archivo,'utf8')).trim().split('\n').filter(Boolean).map(s=>JSON.parse(s));
  const [year,month]=mes.split('-').map(Number),inicio=Date.UTC(year,month-1),fin=Date.UTC(year,month);
  const hasta=Math.min(fin,Date.now());
  if(hasta<=inicio)throw Error('El mes todavía no empezó.');
  // Cuenta minutos de todo el mes transcurrido. Los huecos no se convierten en disponibilidad.
  const slots=new Map();
  for(const r of rows){const t=Date.parse(r.fecha);if(t>=inicio&&t<hasta){const k=Math.floor((t-inicio)/60000);slots.set(k,(slots.get(k)??true)&&r.disponible);}}
  const esperados=Math.ceil((hasta-inicio)/60000),buenos=[...slots.values()].filter(Boolean).length;
  return {mes,zona:'UTC',minutos_esperados:esperados,minutos_medidos:slots.size,minutos_disponibles:buenos,
    sin_medicion:esperados-slots.size,disponibilidad_pct:100*buenos/esperados,mes_completo:Date.now()>=fin,
    cumple_99:Date.now()>=fin&&100*buenos/esperados>=99};
}
if(require.main===module){
  require('dotenv').config({path:path.join(root,'.env.inicio.local'),quiet:true});
  require('dotenv').config({path:path.join(root,'.env'),quiet:true});
  const [cmd,arg]=process.argv.slice(2);
  const task=cmd==='respaldo'?()=>respaldo():cmd==='restaurar'?()=>restaurar(arg):cmd==='monitor'?()=>monitor():cmd==='disponibilidad'?()=>disponibilidad(arg):null;
  if(!task){console.error('Uso: node scripts/operacion.cjs respaldo|restaurar CARPETA|monitor|disponibilidad YYYY-MM');process.exitCode=1;}
  else task().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
}
module.exports={respaldo,restaurar,monitor,disponibilidad,huellas};
