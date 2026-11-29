import Tokenizer from '../tokenizer.ts'
import Asm from '../asm.ts'
import Base from './base.ts'
import DataElement from './dataElement.ts'

export class Delete extends Base{
    element:DataElement|null = null
    freesHeap = false

    constructor(parent:Base){
        super(parent)
    }

    set(tokenizer:Tokenizer){
        tokenizer.get()
        const name = tokenizer.get()
        if(!name||!/^[a-z_$][\w$]*$/i.test(name)){
            throw new Error('Delete expects a variable name')
        }
        const element = this.parent?.getData(name)
        if(!element){
            throw new Error(`Unknown delete target "${name}"`)
        }
        if(element.isParameter){
            throw new Error(`Cannot delete borrowed parameter "${name}"`)
        }
        if(element.isArray){
            if(!element.dynamicArray){
                throw new Error(`Cannot delete static array "${name}"`)
            }
        }else if(element.type==='string'){
            this.freesHeap = element.isHeapAllocated
            element.isHeapAllocated = false
        }else if(element.classType&&element.isHeapAllocated){
            this.freesHeap = true
            element.isHeapAllocated = false
        }else{
            throw new Error(`Cannot delete non-heap value "${name}"`)
        }
        this.element = element
        while(tokenizer.has()){
            const token = tokenizer.get()
            if(token==='\n'||token===';'){
                break
            }
            throw new Error('Delete expects a single variable name')
        }
    }

    asm(ASM:Asm){
        const element = this.element
        if(!element?.name){
            throw new Error('Delete target is not initialized')
        }
        if(element.isArray){
            ASM.addImport('msvcrt','free')
            ASM.addCode(`mov rcx, [${element.name}]`)
            ASM.addCode('sub rsp, 40')
            ASM.addCode('call [free]')
            ASM.addCode('add rsp, 40')
            ASM.addCode(`mov qword [${element.name}], 0`)
            ASM.addCode(`mov qword [${element.name}__length], 0`)
            ASM.addCode(`mov qword [${element.name}__capacity], 0`)
            return
        }
        if(this.freesHeap){
            ASM.addImport('msvcrt','free')
            ASM.addCode(`mov rcx, [${element.name}]`)
            ASM.addCode('sub rsp, 40')
            ASM.addCode('call [free]')
            ASM.addCode('add rsp, 40')
        }
        ASM.addCode(`mov qword [${element.name}], 0`)
    }

    static test(active:Base,tokenizer:Tokenizer){
        const token = tokenizer.get()
        if(token!=='delete'){
            tokenizer.move(-1)
            return null
        }
        tokenizer.move(-1)
        const statement = new Delete(active)
        statement.set(tokenizer)
        active.children.push(statement)
        return statement
    }
}

export default Delete
