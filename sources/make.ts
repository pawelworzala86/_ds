import Tokenizer from "./tokenizer.ts"
import Asm from "./asm.ts"
import Base from "./elements/base.ts"

import Data from "./elements/data.ts"
import Assign from "./elements/assign.ts"
import Delete from "./elements/delete.ts"
import Invoke from "./elements/invoke.ts"
import Declare from "./elements/declare.ts"
import Func from "./elements/func.ts"
import Call from "./elements/call.ts"
import Import from "./elements/import.ts"
import Export from "./elements/export.ts"
import Class from "./elements/class.ts"
import Prototype from "./elements/prototype.ts"
import Iff from "./elements/iff.ts"
import For from "./elements/for.ts"
import While from "./elements/while.ts"
import Switch from "./elements/switch.ts"
import Break from "./elements/break.ts"
import Return from "./elements/return.ts"
import Await from "./elements/await.ts"
import DebuggerStatement from "./elements/debugger.ts"
import Timeout from "./elements/timeout.ts"
import ClearTimeout from "./elements/clearTimeout.ts"
import New from "./elements/new.ts"
import TypeDeclaration from "./elements/typeDeclaration.ts"
import TypePrototypeRegistry from "./elements/typePrototype.ts"

export class Make{
    constructor(){
    }
    static compile(ASM:Asm,active:Base,tokenizer:Tokenizer,filePath:string|null=null){
        tokenizer.debugEnabled = ASM.debugEnabled
        tokenizer.debugDapEnabled = ASM.debugDapEnabled
        if(filePath){
            tokenizer.sourceFile = filePath
        }
        if(!active.parent){
            TypePrototypeRegistry.predeclareTypes(tokenizer.tokens)
        }
        Func.predeclare(active,tokenizer)
        let lastCheckpointLine = -1
        const nonExecutableTokens = new Set(['\n','{','}',';',',',':','function','class','type','interface','import','export','else'])
        while(tokenizer.has()){
            const tokenIndex = tokenizer.index
            const token = tokenizer.tokens[tokenIndex]
            const line = tokenizer.tokenLines[tokenIndex]??1
            const asyncFunction=token==='async'&&tokenizer.tokens[tokenIndex+1]==='function'
            if(ASM.debugDapEnabled
                &&tokenizer.sourceFile
                &&!(active instanceof Class)
                &&!nonExecutableTokens.has(token)
                &&!asyncFunction
                &&line!==lastCheckpointLine
                &&token!=='debugger'){
                const checkpoint = new DebuggerStatement(active)
                checkpoint.setLocation(tokenizer,tokenIndex)
                active.children.push(checkpoint)
                lastCheckpointLine = line
            }
            if(TypeDeclaration.test(active,tokenizer)){
            }else if(Data.test(active,tokenizer,active instanceof Class)){
            }else if(Delete.test(active,tokenizer)){
            }else if(Assign.test(active,tokenizer)){
            }else if(Declare.test(active,tokenizer)){
            }else if(Timeout.test(active,tokenizer)){
            }else if(ClearTimeout.test(active,tokenizer)){
            }else if(New.test(active,tokenizer)){
            }else if(Invoke.test(active,tokenizer)){
            }else if(Await.test(active,tokenizer)){
            }else if(DebuggerStatement.test(active,tokenizer)){
            }else if(Func.test(active,tokenizer,ASM,active instanceof Class)){
            }else if(Call.test(active,tokenizer)){
            }else if(Import.test(active,tokenizer,filePath,ASM)){
            }else if(Export.test(active,tokenizer)){
            }else if(Class.test(active,tokenizer,ASM)){
            }else if(Prototype.test(active,tokenizer,ASM)){
            }else if(Switch.test(active,tokenizer)){
            }else if(Iff.test(active,tokenizer)){
            }else if(For.test(active,tokenizer)){
            }else if(While.test(active,tokenizer)){
            }else if(Break.test(active,tokenizer)){
            }else if(Return.test(active,tokenizer)){
            }else{
                const token = tokenizer.get()
                ASM.addCodeNLN(token+' ')
            }
        }
        active.prepareFunctionCalls()
        //console.log('ACTIVE::',active.EXPORT)
        active.linkExports()
    }
}

export default Make