import Tokenizer from '../tokenizer.ts'
import Asm from '../asm.ts'
import Base from './base.ts'
import Call from './call.ts'
import {stringData} from '../stringLiteral.ts'

let debuggerId = 0

type DebugVariable = {
    name:string
    kind:'argument'|'local'|'global'
    call:Call
}

function escapedStringData(value:string){
    return stringData(JSON.stringify(value).slice(1,-1))
}

export class DebuggerStatement extends Base{
    filePath:string|null = null
    line = 1
    sourceLine = ''
    functionName:string|null = null
    variables:DebugVariable[] = []

    constructor(parent:Base){
        super(parent)
    }

    set(tokenizer:Tokenizer){
        const tokenIndex = tokenizer.index
        if(tokenizer.get()!=='debugger'){
            throw new Error('Invalid debugger statement')
        }
        this.setLocation(tokenizer,tokenIndex)
        if(tokenizer.tokens[tokenizer.index]===';'){
            tokenizer.get()
        }
        if(!tokenizer.debugEnabled){
            return
        }
    }

    setLocation(tokenizer:Tokenizer,tokenIndex:number){
        this.filePath = tokenizer.sourceFile
        this.line = tokenizer.tokenLines[tokenIndex]??1
        this.sourceLine = tokenizer.getSourceLine(tokenIndex)
        if(!tokenizer.debugEnabled){
            return
        }
        const functionScope = this.findFunctionScope()
        this.functionName = (functionScope as (Base&{debugFunctionName?:string|null})|null)?.debugFunctionName??null
        const classScope = functionScope?.classElement?functionScope.parent:null
        const seen = new Set<string>()
        for(let scope:Base|null=this.parent;scope;scope=scope.parent){
            if(scope===classScope){
                continue
            }
            for(const data of scope.DATA){
                const name = data.name
                if(!name||name.startsWith('__ds_')||!/^[$a-z_][\w$]*$/i.test(name)||seen.has(name)){
                    continue
                }
                seen.add(name)
                this.variables.push(this.createVariable(scope,name))
            }
        }
    }

    findFunctionScope(){
        for(let scope:Base|null=this.parent;scope;scope=scope.parent){
            if(scope.isFunctionScope){
                return scope
            }
        }
        return null
    }

    createVariable(scope:Base,name:string):DebugVariable{
        const call = new Call(scope)
        call.set(new Tokenizer(`console.log('${name}:',${name})`))
        const data = scope.DATA.find(value=>value.name===name)
        const kind = data?.isParameter?'argument':scope.isFunctionScope?'local':'global'
        return {name,kind,call}
    }

    asm(ASM:Asm){
        if(!ASM.debugEnabled){
            return
        }
        const id = ++debuggerId
        const fileLabel = `__ds_debug_file_${id}`
        const lineLabel = `__ds_debug_line_${id}`
        const locationFormat = `__ds_debug_location_format_${id}`
        const promptLabel = `__ds_debug_prompt_${id}`
        const drainLabel = `__ds_debug_drain_${id}`
        const doneLabel = `__ds_debug_done_${id}`
        const quitLabel = `__ds_debug_quit_${id}`
        const stopLabel = `__ds_debug_stop_${id}`

        ASM.addImport('msvcrt','printf')
        ASM.addImport('msvcrt','getchar')
        ASM.addImport('msvcrt','fflush')
        ASM.addImport('kernel32','ExitProcess')
        ASM.addData(`${fileLabel} ${escapedStringData(this.filePath??'<source>')}`)
        ASM.addData(`${lineLabel} ${escapedStringData(this.sourceLine)}`)
        ASM.addData(`${locationFormat} ${stringData('%s:%d: %s\\n')}`)
        ASM.addData(`${promptLabel} ${stringData('Debugger paused. Press Enter to continue or q then Enter to quit.\\n')}`)
        if(ASM.debugDapEnabled){
            const metadata = {
                file:this.filePath??'<source>',
                line:this.line,
                functionName:this.functionName,
                variables:this.variables.map(({name,kind})=>({name,kind}))
            }
            ASM.addData(`${stopLabel} ${escapedStringData(`__DS_STOP__${JSON.stringify(metadata)}\n`)}`)
            ASM.addCode(`invoke printf addr ${stopLabel}`)
            if(this.filePath){
                ASM.addDebugLocation({
                    file:this.filePath,
                    line:this.line,
                    functionName:this.functionName,
                    variables:metadata.variables
                })
            }
        }
        ASM.addCode(`invoke printf addr ${locationFormat}, addr ${fileLabel}, ${this.line}, addr ${lineLabel}`)
        for(const variable of this.variables){
            variable.call.asm(ASM)
        }
        ASM.addCode(`invoke printf addr ${promptLabel}`)
        ASM.addCode('xor ecx, ecx')
        ASM.addCode('sub rsp, 40')
        ASM.addCode('call [fflush]')
        ASM.addCode('add rsp, 40')
        ASM.addCode('sub rsp, 40')
        ASM.addCode('call [getchar]')
        ASM.addCode('add rsp, 40')
        ASM.addCode('cmp eax, 113')
        ASM.addCode(`je ${quitLabel}`)
        ASM.addCode('cmp eax, 10')
        ASM.addCode(`je ${doneLabel}`)
        ASM.addCode('cmp eax, 13')
        ASM.addCode(`je ${doneLabel}`)
        ASM.addCode(`${drainLabel}:`)
        ASM.addCode('sub rsp, 40')
        ASM.addCode('call [getchar]')
        ASM.addCode('add rsp, 40')
        ASM.addCode('cmp eax, 10')
        ASM.addCode(`je ${doneLabel}`)
        ASM.addCode('cmp eax, -1')
        ASM.addCode(`jne ${drainLabel}`)
        ASM.addCode(`jmp ${doneLabel}`)
        ASM.addCode(`${quitLabel}:`)
        ASM.addCode('xor ecx, ecx')
        ASM.addCode('sub rsp, 40')
        ASM.addCode('call [ExitProcess]')
        ASM.addCode('add rsp, 40')
        ASM.addCode(`${doneLabel}:`)
    }

    static test(active:Base,tokenizer:Tokenizer){
        const token = tokenizer.get()
        if(token==='debugger'){
            tokenizer.move(-1)
            const statement = new DebuggerStatement(active)
            statement.set(tokenizer)
            active.children.push(statement)
            return statement
        }
        tokenizer.move(-1)
        return null
    }
}

export default DebuggerStatement
