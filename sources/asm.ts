import {getGCRuntime} from './gcRuntime.ts'

let programEndId = 0

export type DebugLocation = {
    file:string
    line:number
    functionName:string|null
    variables:{name:string,kind:'argument'|'local'|'global'}[]
}

export class Asm{
    runtimeOwner:Asm|null = null
    data:any = []
    code:any = []
    proc:any = []
    imp:any = {}
    hasBackgroundThreads = false
    debugEnabled = false
    debugDapEnabled = false
    debugLocations:DebugLocation[] = []
    addData(_data:string){
        this.data.push(_data+'\n')
    }
    addCode(_code:string){
        this.code.push(_code+'\n')
    }
    addCodeNLN(_code:string){
        this.code.push(_code)
    }
    addProc(_proc:string){
        this.proc.push(_proc+'\n')
    }
    getCode(){
        return this.code
    }
    getData(){
        return this.data
    }
    addImport(dll:string,func:string){
        if(!this.imp[dll]){
            this.imp[dll] = []
        }
        if(!this.imp[dll].includes(func)){
            this.imp[dll].push(func)
        }
    }
    addDebugLocation(location:DebugLocation){
        this.debugLocations.push(location)
    }
    markBackgroundThreads(){
        this.hasBackgroundThreads = true
    }
    getASMCode(){
        let codeTxt = this.code.join('')
        let procTxt = this.proc.join('')
        let dataTxt = this.data.join('')
        let impTxt = ''
        const hasGarbageCollectedAllocations = ['malloc','calloc','realloc'].some(name=>
            this.imp.msvcrt?.includes(name)
        )
        if(hasGarbageCollectedAllocations){
            const rewriteMemoryCall = (_match:string,name:string)=>{
                const wrapper = name.toLowerCase()==='malloc'?'alloc':name.toLowerCase()
                return `call __ds_gc_${wrapper}`
            }
            codeTxt = codeTxt.replace(/\bcall\s+\[(malloc|calloc|realloc|free)\]/gi,rewriteMemoryCall)
            procTxt = procTxt.replace(/\bcall\s+\[(malloc|calloc|realloc|free)\]/gi,rewriteMemoryCall)
            procTxt += getGCRuntime(this.hasBackgroundThreads)
            for(const name of ['malloc','calloc','realloc','free']){
                this.addImport('msvcrt',name)
            }
            this.addImport('kernel32','AcquireSRWLockExclusive')
            this.addImport('kernel32','ReleaseSRWLockExclusive')
            this.addImport('kernel32','GetCurrentThreadStackLimits')
            dataTxt = `__ds_gc_lock dq 0
__ds_gc_head dq 0
__ds_gc_total dq 0
__ds_gc_threshold dq 1048576
__ds_gc_changed dq 0
__ds_gc_min dq 0
__ds_gc_max dq 0
__ds_gc_buckets dq ${Array(4096).fill('0').join(',')}
__ds_gc_static_begin:
${dataTxt}`
            if(this.hasBackgroundThreads){
                dataTxt += '__ds_active_threads dq 0\n'
            }
            dataTxt += '__ds_gc_static_end:\n'
        }
        const programEnd = `__ds_program_end_${++programEndId}`
        const waitForBackgroundThreads = this.hasBackgroundThreads
            ? [
                '__ds_wait_for_background_threads:',
                'cmp qword [__ds_active_threads], 0',
                `je ${programEnd}`,
                'mov ecx, 10',
                'sub rsp, 32',
                'call [Sleep]',
                'add rsp, 32',
                'jmp __ds_wait_for_background_threads'
            ].join('\n')
            : ''
        if(this.hasBackgroundThreads){
            this.addImport('kernel32','Sleep')
            if(!hasGarbageCollectedAllocations){
                dataTxt += '__ds_active_threads dq 0\n'
            }
        }
        for(let dll of Object.keys(this.imp)){
            let functions:any = []
            this.imp[dll].map((funcName:any)=>{
                functions.push(`${funcName},'${funcName}'`)
            })
            impTxt += `import '${dll}.dll',${functions.join(',')}\n`
        }
        return `.code
        ${codeTxt}
        ${waitForBackgroundThreads}
        jmp ${programEnd}
        ${procTxt}
    ${programEnd}:
        ret
    .data
        ${dataTxt}
    .import
        ${impTxt}
    `
    }
}

export default Asm