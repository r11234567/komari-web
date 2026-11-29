import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
const root=new URL('../../',import.meta.url);
registerHooks({
 resolve(specifier,context,next){
  if(specifier==='@/api/connect/workspace')return{url:new URL('./workspace.ts',import.meta.url).href,shortCircuit:true};
  if(specifier==='@/contexts/ConnectContext')return{url:new URL('./connect.ts',import.meta.url).href,shortCircuit:true};
  if(specifier==='@/api/connect/client')return{url:new URL('./connect.ts',import.meta.url).href,shortCircuit:true};
  if(specifier==='@/api/connect/trustedCredential')return{url:new URL('./trusted.ts',import.meta.url).href,shortCircuit:true};
  if(specifier.startsWith('@/'))specifier=new URL('src/'+specifier.slice(2),root).href;
  if(specifier.startsWith('.')||specifier.startsWith('file:')){
   const url=specifier.startsWith('file:')?new URL(specifier):new URL(specifier,context.parentURL);
   if(url.href.replace(/\.(tsx?|jsx?)$/, '')===new URL('src/contexts/ConnectContext',root).href)return{url:new URL('./connect.ts',import.meta.url).href,shortCircuit:true};
   const path=fileURLToPath(url);
   for(const suffix of ['', '.ts','.tsx']){
    if(existsSync(path+suffix)&&/\.(ts|tsx)$/.test(path+suffix))return{url:pathToFileURL(path+suffix).href,shortCircuit:true};
   }
  }
  return next(specifier,context);
 },
 load(url,context,next){
  if(url.startsWith(root.href)&&/\.(ts|tsx)$/.test(url))return{format:'module',shortCircuit:true,source:ts.transpileModule(readFileSync(fileURLToPath(url),'utf8'),{fileName:fileURLToPath(url),compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,verbatimModuleSyntax:true}}).outputText};
  return next(url,context);
 },
});
