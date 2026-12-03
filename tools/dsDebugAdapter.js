import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'

const stopMarker = '__DS_STOP__'
const pausePrompt = 'Debugger paused. Press Enter to continue or q then Enter to quit.'
const compilerPath = path.resolve(import.meta.dirname,'../sources/compile.ts')
let input = Buffer.alloc(0)
let nextSequence = 1
let nextBreakpointId = 1
let launchArguments = null
let debuggee = null
let currentStop = null
let currentVariables = {arguments:[],locals:[],globals:[]}
let runMode = {kind:'continue'}
let pauseRequested = false
let debugBlock = null
let outputBuffer = ''
let debugLocations = null
let exited = false
const breakpointsBySource = new Map()
const variableReferences = new Map()

function send(message){
    const body = Buffer.from(JSON.stringify(message),'utf8')
    process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`)
    process.stdout.write(body)
}

function respond(request,body={},success=true,message){
    send({
        seq:nextSequence++,
        type:'response',
        request_seq:request.seq,
        command:request.command,
        success,
        ...(message?{message}:{}),
        body
    })
}

function event(name,body={}){
    send({seq:nextSequence++,type:'event',event:name,body})
}

function normalizeFile(file){
    const resolved = path.resolve(file)
    return process.platform==='win32'?resolved.toLowerCase():resolved
}

function getSourcePath(source){
    if(source?.path){
        return path.resolve(source.path)
    }
    if(source?.name&&launchArguments?.cwd){
        return path.resolve(launchArguments.cwd,source.name)
    }
    return null
}

function getBreakpointLocations(file){
    if(!debugLocations||!file){
        return null
    }
    return debugLocations.get(normalizeFile(file))??new Set()
}

function makeBreakpoint(sourceFile,requested){
    const line = Number(requested.line)
    const locations = getBreakpointLocations(sourceFile)
    const verified = locations?locations.has(line):false
    return {
        id:nextBreakpointId++,
        line,
        verified,
        ...(requested.condition?{message:'Conditional breakpoints are not supported'}:
            verified?{}:{message:locations?'No executable statement on this line':'Waiting for compilation'})
    }
}

function updateBreakpointVerification(){
    for(const [file,breakpoints] of breakpointsBySource){
        const locations = getBreakpointLocations(file)
        for(const breakpoint of breakpoints){
            const verified = Boolean(locations?.has(breakpoint.line))
            breakpoint.verified = verified
            breakpoint.message = verified?undefined:'No executable statement on this line'
            event('breakpoint',{reason:'changed',breakpoint:{
                id:breakpoint.id,
                verified,
                line:breakpoint.line,
                ...(breakpoint.message?{message:breakpoint.message}:{})
            }})
        }
    }
}

function output(text,category='stdout'){
    if(text){
        event('output',{category,output:text})
    }
}

function parseVariableValues(stop,lines){
    const values = new Map()
    for(const line of lines){
        const separator = line.indexOf(': ')
        if(separator>0){
            values.set(line.slice(0,separator),line.slice(separator+2).trim())
        }
    }
    const result = {arguments:[],locals:[],globals:[]}
    for(const variable of stop.variables??[]){
        const kind = variable.kind==='argument'?'arguments':variable.kind==='global'?'globals':'locals'
        result[kind].push({
            name:variable.name,
            value:values.get(variable.name)??'<unavailable>',
            type:'string',
            variablesReference:0
        })
    }
    return result
}

function hasBreakpoint(stop){
    const locations = breakpointsBySource.get(normalizeFile(stop.file))??[]
    return locations.find(breakpoint=>breakpoint.verified&&breakpoint.line===stop.line)??null
}

function shouldStop(stop){
    const breakpoint = hasBreakpoint(stop)
    if(breakpoint){
        return {reason:'breakpoint',breakpoint}
    }
    if(pauseRequested){
        pauseRequested = false
        return {reason:'pause'}
    }
    if(runMode.kind==='stepIn'){
        return {reason:'step'}
    }
    if(runMode.kind==='next'&&(
        runMode.functionName===null||stop.functionName===runMode.functionName
    )){
        return {reason:'step'}
    }
    if(runMode.kind==='stepOut'&&stop.functionName!==runMode.functionName){
        return {reason:'step'}
    }
    return null
}

function finishDebugBlock(){
    if(!debugBlock){
        return
    }
    const {stop,lines} = debugBlock
    debugBlock = null
    const stopReason = shouldStop(stop)
    if(!stopReason){
        debuggee?.stdin.write('\n')
        return
    }
    currentStop = stop
    currentVariables = parseVariableValues(stop,lines)
    runMode = {kind:'continue'}
    const hitBreakpointIds = stopReason.breakpoint?[stopReason.breakpoint.id]:undefined
    event('stopped',{
        reason:stopReason.reason,
        description:stopReason.reason==='breakpoint'?'Breakpoint hit':undefined,
        threadId:1,
        allThreadsStopped:true,
        ...(hitBreakpointIds?{hitBreakpointIds}:{})
    })
}

function handleOutputLine(line){
    if(debugBlock){
        if(line===pausePrompt){
            finishDebugBlock()
        }else{
            debugBlock.lines.push(line)
        }
        return
    }
    if(line.startsWith(stopMarker)){
        try{
            const stop = JSON.parse(line.slice(stopMarker.length))
            debugBlock = {stop,lines:[]}
        }catch(error){
            output(`Invalid debugger stop metadata: ${error.message}\n`,'stderr')
        }
        return
    }
    output(`${line}\n`)
}

function handleDebuggeeOutput(chunk){
    outputBuffer+=chunk
    let newline = outputBuffer.indexOf('\n')
    while(newline!==-1){
        const line = outputBuffer.slice(0,newline).replace(/\r$/,'')
        outputBuffer = outputBuffer.slice(newline+1)
        handleOutputLine(line)
        newline = outputBuffer.indexOf('\n')
    }
}

function sourceBreakpoints(request){
    const sourceFile = getSourcePath(request.arguments?.source)
    if(!sourceFile){
        respond(request,{breakpoints:[]})
        return
    }
    const requested = request.arguments?.breakpoints
        ??request.arguments?.lines?.map(line=>({line}))
        ??[]
    const breakpoints = requested.map(item=>makeBreakpoint(sourceFile,item))
    breakpointsBySource.set(normalizeFile(sourceFile),breakpoints)
    respond(request,{breakpoints})
}

function stopInfoForFrame(){
    if(!currentStop){
        return null
    }
    const frameName = currentStop.functionName
        ?`${currentStop.functionName} (${path.basename(currentStop.file)}:${currentStop.line})`
        :`${path.basename(currentStop.file)}:${currentStop.line}`
    return {
        id:1,
        name:frameName,
        source:{name:path.basename(currentStop.file),path:currentStop.file},
        line:currentStop.line,
        column:1
    }
}

function requestContinue(request,kind){
    const functionName = currentStop?.functionName??null
    runMode = {kind,...(kind==='continue'?{}:{functionName})}
    currentStop = null
    currentVariables = {arguments:[],locals:[],globals:[]}
    variableReferences.clear()
    respond(request,kind==='continue'?{allThreadsContinued:true}:{})
    if(debuggee?.stdin.writable){
        debuggee.stdin.write('\n')
    }
    event('continued',{threadId:1,allThreadsContinued:true})
}

function finishSession(exitCode){
    if(exited){
        return
    }
    exited = true
    if(outputBuffer){
        handleOutputLine(outputBuffer.replace(/\r$/,''))
        outputBuffer = ''
    }
    event('exited',{exitCode:exitCode??1})
    event('terminated')
}

function launchDebuggee(){
    const program = launchArguments?.program
    if(!program){
        output('Launch configuration requires a source "program" path.\n','stderr')
        finishSession(1)
        return
    }
    const workingDirectory = path.resolve(launchArguments.cwd??launchArguments.workspaceFolder??path.dirname(program))
    const sourceFile = path.resolve(workingDirectory,program)
    const targetFile = path.resolve(
        workingDirectory,
        launchArguments.outFile??path.join('dist',`${path.basename(sourceFile,path.extname(sourceFile))}.exe`)
    )
    fs.mkdirSync(path.dirname(targetFile),{recursive:true})
    const compiler = spawn(process.execPath,[compilerPath,sourceFile,targetFile,'--debug-dap'],{
        cwd:workingDirectory,
        windowsHide:true,
        stdio:['ignore','ignore','pipe']
    })
    let compilerError = ''
    compiler.stderr.setEncoding('utf8')
    compiler.stderr.on('data',chunk=>{
        compilerError+=chunk
        if(compilerError.length>12000){
            compilerError=compilerError.slice(-12000)
        }
    })
    compiler.on('error',error=>{
        output(`Unable to start the _DS compiler: ${error.message}\n`,'stderr')
        finishSession(1)
    })
    compiler.on('close',code=>{
        if(code!==0){
            output(compilerError||`_DS compilation failed with exit code ${code}.\n`,'stderr')
            finishSession(code)
            return
        }
        let symbols
        try{
            symbols=JSON.parse(fs.readFileSync(`${targetFile}.dsdbg`,'utf8'))
        }catch(error){
            output(`Unable to read debugger symbols: ${error.message}\n`,'stderr')
            finishSession(1)
            return
        }
        if(symbols.version!==1||!Array.isArray(symbols.locations)){
            output('Unsupported or invalid .dsdbg symbol file.\n','stderr')
            finishSession(1)
            return
        }
        debugLocations=new Map()
        for(const location of symbols.locations){
            const key=normalizeFile(location.file)
            if(!debugLocations.has(key)){
                debugLocations.set(key,new Set())
            }
            debugLocations.get(key).add(location.line)
        }
        updateBreakpointVerification()
        const executable=launchArguments.runtimeExecutable
            ?path.resolve(workingDirectory,launchArguments.runtimeExecutable)
            :targetFile
        debuggee=spawn(executable,launchArguments.args??[],{
            cwd:workingDirectory,
            env:{...process.env,...launchArguments.env},
            windowsHide:true,
            stdio:['pipe','pipe','pipe']
        })
        debuggee.stdout.setEncoding('utf8')
        debuggee.stdout.on('data',handleDebuggeeOutput)
        debuggee.stderr.setEncoding('utf8')
        debuggee.stderr.on('data',chunk=>output(chunk,'stderr'))
        debuggee.on('error',error=>{
            output(`Unable to start the compiled program: ${error.message}\n`,'stderr')
            finishSession(1)
        })
        debuggee.on('close',finishSession)
    })
}

function terminateDebuggee(){
    if(debuggee&&!debuggee.killed){
        debuggee.kill()
    }
}

function handleRequest(request){
    switch(request.command){
        case 'initialize':
            respond(request,{
                supportsConfigurationDoneRequest:true,
                supportsConditionalBreakpoints:false,
                supportsFunctionBreakpoints:false,
                supportsExceptionInfoRequest:false,
                supportsPauseRequest:true,
                supportsTerminateRequest:true,
                supportsSetVariable:false,
                supportsStepBack:false
            })
            break
        case 'launch':
            launchArguments=request.arguments??{}
            exited=false
            respond(request)
            event('initialized')
            break
        case 'setBreakpoints':
            sourceBreakpoints(request)
            break
        case 'setExceptionBreakpoints':
            respond(request)
            break
        case 'configurationDone':
            respond(request)
            launchDebuggee()
            break
        case 'threads':
            respond(request,{threads:[{id:1,name:'_DS main thread'}]})
            break
        case 'stackTrace': {
            const frame=stopInfoForFrame()
            respond(request,{stackFrames:frame?[frame]:[],totalFrames:frame?1:0})
            break
        }
        case 'scopes': {
            const scopes=[]
            const addScope=(name,kind)=>{
                if(currentVariables[kind].length){
                    const variablesReference=nextSequence++
                    variableReferences.set(variablesReference,currentVariables[kind])
                    scopes.push({name,variablesReference,expensive:false})
                }
            }
            addScope('Arguments','arguments')
            addScope('Locals','locals')
            addScope('Globals','globals')
            respond(request,{scopes})
            break
        }
        case 'variables':
            respond(request,{variables:variableReferences.get(request.arguments?.variablesReference)??[]})
            break
        case 'continue':
            requestContinue(request,'continue')
            break
        case 'next':
            requestContinue(request,'next')
            break
        case 'stepIn':
            requestContinue(request,'stepIn')
            break
        case 'stepOut':
            requestContinue(request,'stepOut')
            break
        case 'pause':
            pauseRequested=true
            respond(request)
            break
        case 'terminate':
        case 'disconnect':
            respond(request)
            terminateDebuggee()
            break
        default:
            respond(request,{},false,`Unsupported DAP request: ${request.command}`)
    }
}

function handleInput(){
    while(true){
        const separator=input.indexOf('\r\n\r\n')
        if(separator===-1){
            return
        }
        const headers=input.subarray(0,separator).toString('ascii')
        const match=headers.match(/Content-Length:\s*(\d+)/i)
        if(!match){
            process.stderr.write('DAP message is missing Content-Length.\n')
            process.exitCode=1
            return
        }
        const contentLength=Number(match[1])
        const messageStart=separator+4
        if(input.length<messageStart+contentLength){
            return
        }
        const message=input.subarray(messageStart,messageStart+contentLength).toString('utf8')
        input=input.subarray(messageStart+contentLength)
        try{
            handleRequest(JSON.parse(message))
        }catch(error){
            process.stderr.write(`${error.stack??error}\n`)
        }
    }
}

process.stdin.on('data',chunk=>{
    input=Buffer.concat([input,chunk])
    handleInput()
})
process.stdin.on('end',()=>{
    terminateDebuggee()
})
