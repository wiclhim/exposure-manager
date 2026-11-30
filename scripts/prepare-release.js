'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');

function canonical(source){
  return source.replace(/\r\n/g,'\n')
    .replace(/\?v=[a-f0-9]{20}(?=["')])/g,'')
    .replace(/(<meta name="app-version" content=")[^"]*("\s*\/>)/g,'$1development$2')
    .replace(/const APP_VERSION = '[^']*';/g,"const APP_VERSION = 'development';");
}
function prepareRelease(root=path.join(__dirname,'..')){
  const files=fs.readdirSync(root,{withFileTypes:true}).filter(entry=>entry.isFile()&&/\.(js|css|html|webmanifest)$/.test(entry.name)).map(entry=>entry.name).sort();
  const sources=new Map(files.map(file=>[file,canonical(fs.readFileSync(path.join(root,file),'utf8'))]));
  const hash=crypto.createHash('sha256');
  for(const [file,source] of sources)hash.update(file+'\0'+source+'\0');
  const version=hash.digest('hex').slice(0,20);
  for(const [file,source] of sources){
    let output=source;
    if(file==='index.html'){
      if(!output.includes('<meta name="app-version"'))throw Error('Missing application version marker');
      output=output.replace('content="development"',`content="${version}"`)
        .replace(/\b(src|href)="(\/[^"?]+\.(?:js|css))"/g,(_match,attribute,url)=>`${attribute}="${url}?v=${version}"`);
    }
    if(file.endsWith('.css'))output=output.replace(/(@import\s+url\(['"]?)(\/[^'"?)]+\.css)(['"]?\))/g,`$1$2?v=${version}$3`);
    if(file==='sw.js')output=output.replace("const APP_VERSION = 'development';",`const APP_VERSION = '${version}';`);
    const target=path.join(root,file);
    if(fs.readFileSync(target,'utf8').replace(/\r\n/g,'\n')!==output)fs.writeFileSync(target,output);
  }
  fs.writeFileSync(path.join(root,'app-version.json'),JSON.stringify({version})+'\n');
  return version;
}
module.exports={prepareRelease};
if(require.main===module)console.log('Prepared web release '+prepareRelease());
