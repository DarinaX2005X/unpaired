// Only this build substitutes a worker for the loopback services. Generate
// static assets into a clean staging directory without exposing the repository.
import {build} from 'vite'
import {readFile,writeFile,mkdir,readdir,copyFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import react from '@vitejs/plugin-react'
const repo=fileURLToPath(new URL('../',import.meta.url))
const dest=resolve(process.argv[2]||join(repo,'dist/hosted'))
if ((await readdir(dest).catch(()=>[])).some(n=>!['.vercel','.gitignore'].includes(n)))throw Error('Choose an empty staging folder.')
const pub=join(dest,'public')
const cryptoShim=fileURLToPath(new URL('./crypto.mjs',import.meta.url)).replaceAll('\\','/')
const adapter=()=>({
 name:'local-review-only',enforce:'pre',
 transform(code,id){
   if(!/\/server\/(wallet|seed|treasury|research)\.mjs$/.test(id))return
   let source=code.replace("from 'node:crypto'",'from '+JSON.stringify(cryptoShim))
   if(id.endsWith('/research.mjs')){
     if(!source.includes('const signerSource')||!source.includes('const random ='))throw Error('Check the worker integration point')
     source=source.replace("import { Worker } from 'node:worker_threads'",'')
       .replace(/const signerSource[\s\S]*?(?=const random =)/,`import {sign} from '../shared/tickets.mjs'
async function signOffThread(jwk,request) {
 const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSA-PSS',hash:'SHA-384'},true,['sign'])
 return sign(key,request)
}
`)
   }
   if(id.endsWith('/wallet.mjs')){
     if(!source.includes('function sandbox(')||!source.includes('const hash ='))throw Error('Review the sandbox wallet boundary')
     source=source.slice(0,source.indexOf('const hash =')).replace(/^import .*from 'node:.*'$/gm,'')
       .replace("if (mode === 'testnet') return testnet(db, config.secret, env)","if (mode !== 'sandbox') throw Error('Only the simulated wallet is available')")
   }
   if(source.includes('node:')||source.includes('childProcess'))throw Error('Unexpected server dependency')
   return 'import {Buffer} from '+JSON.stringify(cryptoShim)+'\n'+source
 }
})
await build({root:repo,mode:'review',configFile:false,plugins:[react()],worker:{format:'es',plugins:()=>[adapter()]},build:{outDir:pub,emptyOutDir:false,assetsInlineLimit:0}})
await mkdir(join(pub,'treasury'),{recursive:true})
await copyFile(join(pub,'index.html'),join(pub,'treasury/index.html'))
const headers=[
 {key:'Content-Security-Policy',value:"default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' data: blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"},
 {key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=()'},
 {key:'Referrer-Policy',value:'no-referrer'},
 {key:'X-Content-Type-Options',value:'nosniff'}
]
await writeFile(join(dest,'vercel.json'),JSON.stringify({framework:null,installCommand:'',buildCommand:'',outputDirectory:'public',headers:[{source:'/(.*)',headers}]},null,2))
console.log('Static trial at',dest)
