import fs from 'fs'
import Make from "./make.ts";
import Asm from "./asm.ts";
import CompileASM from './../../_winasm/sources/compile.ts'
import Tokenizer from './tokenizer.ts';
import Base from './elements/base.ts';
import TypePrototypeRegistry from './elements/typePrototype.ts'
import {resetJSONRuntime} from './elements/data/jsonRuntime.ts'


const sourceFile = process.argv[2]
const targetFile = process.argv[3]
const debugDapEnabled = process.argv.includes('--debug-dap')
const debugEnabled = process.argv.includes('--debug')||debugDapEnabled


const source = fs.readFileSync(sourceFile).toString()+'\n'

const tokenizer = new Tokenizer(source)
const root = new Base(null)
TypePrototypeRegistry.reset()
resetJSONRuntime()

const ASM:Asm = new Asm()
ASM.debugEnabled = debugEnabled
ASM.debugDapEnabled = debugDapEnabled

Make.compile(ASM,root,tokenizer,sourceFile)



root.testChangeName()

root.asm(ASM)

const code = ASM.getASMCode()
console.log(code)

const exe = CompileASM(code)
fs.writeFileSync(targetFile,exe)
if(debugDapEnabled){
    const locations = ASM.debugLocations.filter((location,index,array)=>
        array.findIndex(candidate=>candidate.file===location.file&&candidate.line===location.line)===index
    )
    fs.writeFileSync(`${targetFile}.dsdbg`,JSON.stringify({version:1,locations},null,2))
}