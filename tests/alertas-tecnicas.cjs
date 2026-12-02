const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg');const {crearAlertasService}=require('../services/alertasService');
const database=process.env.SCCA_TEST_DATABASE,port=Number(process.env.SCCA_TEST_PORT);
if(!database?.startsWith('scca_test_')||!Number.isInteger(port)||port<1024)throw Error('Base temporal local requerida.');
const pool=new Pool({host:'127.0.0.1',port,database,user:'scca_test'});
(async()=>{try{
 assert.equal((await pool.query("SELECT count(*) n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,'0');
 await pool.query(`CREATE TABLE nodo(id int primary key,estado text);INSERT INTO nodo VALUES(1,'activo');
 CREATE TABLE sensor(id int primary key,nodo_id int,activo boolean,alta_en timestamptz,origen text,modelo text);
 INSERT INTO sensor VALUES(1,1,true,now()-interval '1 hour','real','BME680'),
 (2,1,true,now()-interval '1 hour','real','DHT11'),(3,1,true,now(),'real','DHT11'),
 (4,1,true,now()-interval '1 hour','simulado',' bme680 ');
 CREATE TABLE lectura_original(sensor_id int,recibido_en timestamptz);INSERT INTO lectura_original VALUES(2,now());
 CREATE TABLE lectura_cuarentena(payload jsonb,recibido_en timestamptz);
 CREATE TABLE rol(id int,nombre text);INSERT INTO rol VALUES(1,'Administrador'),(2,'Visualizador');
 CREATE TABLE usuario(id int primary key,rol_id int,activo boolean,estado text);INSERT INTO usuario VALUES(1,1,true,'aprobado'),(2,2,true,'aprobado');
 CREATE TABLE alerta(id bigint generated always as identity primary key,tipo text,nodo_id int,regla text,calidad text,valor numeric,periodo_ini timestamptz,periodo_fin timestamptz,generada_en timestamptz default now(),estado text,observacion text,atendida_por int,atendida_en timestamptz,evidencia jsonb);
 CREATE TABLE auditoria_evento(id bigint generated always as identity primary key,usuario_id int,servicio text,entidad text,entidad_id bigint,accion text,motivo text,datos_despues jsonb);`);
 const sql=fs.readFileSync(path.join(__dirname,'../db/06_alertas_tecnicas.sql'),'utf8');await pool.query(sql);await pool.query(sql);
 const svc=crearAlertasService(pool);
 await assert.rejects(svc.comprobar(2,300),e=>e.status===403);
 const results=await Promise.all([svc.comprobar(1,300),svc.comprobar(null,300)]);assert.equal(results.reduce((s,r)=>s+r.abiertas,0),1);
 const alerta=(await svc.listar()).items[0];assert.equal(alerta.regla,'SCCA_SIN_DATOS_SENSOR_1');
 assert.equal((await svc.comprobar(1,300)).abiertas,0);
 await assert.rejects(svc.atender(2,alerta.id,'Revisión del equipo'),e=>e.status===403);
 await svc.atender(1,alerta.id,'Revisión del equipo');assert.equal((await svc.atender(1,alerta.id,'Revisión del equipo')).repetida,true);
 assert.equal((await svc.comprobar(1,300)).abiertas,0);
 await pool.query(`INSERT INTO lectura_cuarentena VALUES('{"sensorId":1}',now())`);
 assert.equal((await svc.comprobar(null,300)).resueltas,1);assert.equal((await svc.listar('resuelta')).items.length,1);
 await pool.query("UPDATE lectura_cuarentena SET recibido_en=now()-interval '1 hour'");assert.equal((await svc.comprobar(null,300)).abiertas,1);
 await pool.query("UPDATE nodo SET estado='mantenimiento'");assert.equal((await svc.comprobar(null,300)).resueltas,1);
 await assert.rejects(svc.comprobar(null,0),e=>e.status===400);await assert.rejects(svc.atender(1,alerta.id,'otra intervención'),e=>e.status===409);
 assert.equal((await pool.query('SELECT count(*) n FROM auditoria_evento')).rows[0].n,'5');
 await pool.query(`UPDATE nodo SET estado='activo';
 INSERT INTO alerta(tipo,nodo_id,regla,calidad,estado) VALUES
 ('tecnica',1,'SCCA_SIN_DATOS_SENSOR_4','sin_datos','atendida'),
 ('ambiental',1,'UMBRAL','valida','abierta');
 UPDATE lectura_original SET recibido_en=now()-interval '1 hour'`);
 assert.deepEqual((await svc.listarVisualizador()).items.map(a=>a.regla),['UMBRAL']);
 const comprobacion=await svc.comprobar(null,300);
 assert.equal(comprobacion.abiertas,2);
 assert.equal(comprobacion.resueltas,1);
 assert.deepEqual((await svc.listarVisualizador()).items.map(a=>a.regla).sort(),['SCCA_SIN_DATOS_SENSOR_1','UMBRAL']);
 assert.equal((await svc.listar('resuelta')).items.filter(a=>a.regla==='SCCA_SIN_DATOS_SENSOR_4').length,1);
 console.log('OK: alertas por sensor, concurrencia, gracia inicial, roles, atención idempotente, recuperación en cuarentena, nuevo episodio, mantenimiento y auditoría.');
}finally{await pool.end();}})().catch(e=>{console.error(e.message);process.exitCode=1;});
