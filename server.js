const http = require('node:http');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const path = require('node:path');
const port = Number(process.env.PORT || 4010);
const internal = port === 4011 ? 4012 : 4011;
const root = __dirname;
const docs = fs.readFileSync(path.join(root, 'redoc.html'), 'utf8')
  .replace('<body>', '<body><nav style="position:relative;z-index:10;padding:14px 20px;background:white;border-bottom:1px solid #ccc;font:16px Arial"><a href="/swagger">Swagger UI</a> · <a href="/openapi.yaml">OpenAPI</a> · <a href="/postman.json">Postman</a></nav>');
const swagger = fs.readFileSync(path.join(root, 'swagger.html'));
const dist = require('swagger-ui-dist').getAbsoluteFSPath();
const spec = fs.readFileSync(path.join(root, 'openapi.yaml'), 'utf8');
const postman = require('./shop.postman_collection.json');
const prism = spawn(process.execPath, [
  path.join(root, 'node_modules/@stoplight/prism-cli/dist/index.js'),
  'mock','--no-multiprocess','-h','127.0.0.1','-p',String(internal),'openapi.yaml'
], { cwd: root, stdio: 'inherit' });

const server = http.createServer((req, res) => {
  const route = req.url.split('?')[0];
  const send = (code,type,body) => {
    res.writeHead(code, {'Content-Type': type + '; charset=utf-8'});
    res.end(body);
  };
  if (['/','/docs','/redoc.html'].includes(route)) return send(200,'text/html',docs);
  if (['/swagger','/swagger/','/swagger.html'].includes(route)) return send(200,'text/html',swagger);
  if (route === '/swagger/swagger-ui.css' || route === '/swagger/swagger-ui-bundle.js') {
    res.setHeader('Content-Type', route.endsWith('.css') ? 'text/css' : 'application/javascript');
    fs.createReadStream(path.join(dist, path.basename(route))).pipe(res);
    return;
  }
  if (route === '/openapi.yaml') return send(200,'application/yaml',spec);
  if (route === '/postman.json') {
    const collection = structuredClone(postman);
    collection.variable[0].value = process.env.RENDER_EXTERNAL_URL?.replace(/\/$/,'') || 'http://127.0.0.1:'+port;
    res.setHeader('Content-Disposition','attachment; filename="shop.postman_collection.json"');
    return send(200,'application/json',JSON.stringify(collection,null,2));
  }
  const health = route === '/health';
  if (!health && !/^\/products(?:\/\d+)?$/.test(route)) return send(404,'text/plain','Нет такого пути');
  const headers = {};
  for (const key of ['accept','content-type','content-length','prefer','origin','access-control-request-method','access-control-request-headers']) {
    if (req.headers[key]) headers[key] = req.headers[key];
  }
  const proxy = http.request({
    hostname:'127.0.0.1', port:internal, path:health ? '/products' : req.url,
    method:health ? 'GET' : req.method, headers:health ? {} : headers
  }, response => {
    if (health) {
      response.resume();
      return send(response.statusCode===200 ? 200 : 503,'text/plain',response.statusCode===200 ? 'OK' : 'Unavailable');
    }
    res.writeHead(response.statusCode,response.headers);
    response.pipe(res);
  });
  proxy.setTimeout(15000,()=>proxy.destroy());
  proxy.on('error',()=> {
    if (!res.headersSent) send(503,'text/plain','Prism запускается. Повторите запрос.');
    else res.destroy();
  });
  if (health) proxy.end();
  else req.pipe(proxy);
});
let stopping = false;
prism.on('exit',()=>{ server.close(); process.exit(stopping ? 0 : 1); });
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{
  stopping=true;
  server.close();
  prism.kill();
});
server.on('error',err=>{ console.error(err); prism.kill(); });
server.listen(port,'0.0.0.0',()=>console.log('HTTP port',port));
