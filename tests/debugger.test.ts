import assert from 'node:assert/strict'
import test from 'node:test'
import Asm from '../sources/asm.ts'
import Base from '../sources/elements/base.ts'
import Make from '../sources/make.ts'
import Tokenizer from '../sources/tokenizer.ts'
import {stringData} from '../sources/stringLiteral.ts'

function compile(source:string,debugEnabled:boolean,debugDapEnabled=false){
    const tokenizer = new Tokenizer(source)
    const root = new Base(null)
    const asm = new Asm()
    asm.debugEnabled = debugEnabled
    asm.debugDapEnabled = debugDapEnabled
    Make.compile(asm,root,tokenizer,'debugger-fixture.ts')
    root.testChangeName()
    root.asm(asm)
    return {code:asm.getASMCode(),locations:asm.debugLocations}
}

test('debugger statement reports its nested source line and visible values',()=>{
    const source = [
        'function inspect(value: number) {',
        '    if (value > 0) {',
        '        debugger;',
        '    }',
        '}',
        'inspect(4)'
    ].join('\n')
    const {code} = compile(source,true)

    assert.match(code,/invoke printf addr __ds_debug_location_format_\d+, addr __ds_debug_file_\d+, 3,/)
    assert.ok(code.includes(`__ds_debug_line_1 ${stringData('        debugger;')}`))
    assert.ok(code.includes(stringData('value:')))
    assert.match(code,/call \[getchar\]/)
    assert.match(code,/__ds_debug_quit_/)
})

test('debugger statement adds no pause code to normal builds',()=>{
    const {code} = compile('debugger;',false)

    assert.doesNotMatch(code,/__ds_debug_location_format|call \[getchar\]/)
})

test('DAP builds add source checkpoints and variable metadata without source debugger statements',()=>{
    const source = [
        'let total: number = 1',
        'function add(value: number): number {',
        '    if (value > 0) {',
        '        let result: number = value + total',
        '        return result',
        '    }',
        '    return 0',
        '}',
        'total = add(total)'
    ].join('\n')+'\n'
    const {code,locations} = compile(source,true,true)

    assert.ok(code.includes('__ds_debug_stop_'))
    assert.match(code,/call \[getchar\]/)
    assert.ok(locations.some(location=>location.line===4&&location.functionName==='add'
        &&location.variables.some(variable=>variable.name==='value'&&variable.kind==='argument')))
    assert.ok(locations.some(location=>location.line===9))
})
