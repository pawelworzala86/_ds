let textA:string = 'test hello world'

console.log(textA)

textA += ' allocated'
delete textA

textA = 'new value'

console.log(textA)

let values:number[] = []
values[0] = 10
delete values
console.log(values.length)

function printText() {
    let textB:string = 'inner text'
    console.log(textB)
    delete textB
}
printText()
printText()