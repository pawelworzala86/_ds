function createTemporaryResources() {
    let text: string = 'temporary'
    text += ' buffer'

    let values: number[] = []
    values.push(42)
}

let retainedText: string = 'keep'
retainedText += ' alive'

let retainedValues: number[] = []
retainedValues.push(99)

let index: number = 0
while (index < 50000) {
    createTemporaryResources()
    index++
}

console.log('automatic GC ok', retainedText, retainedValues[0])
