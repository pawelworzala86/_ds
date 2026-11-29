class GcProbe {
    value: number = 0

    constructor(value: number) {
        this.value = value
    }
}

function createTemporaryResources() {
    let text: string = 'temporary'
    text += ' buffer'

    let values: number[] = []
    values.push(42)

    let probe: GcProbe = new GcProbe(42)
    let floats: Float32Array = new Float32Array([1.5, 2.5])
}

let retainedText: string = 'keep'
retainedText += ' alive'

let retainedValues: number[] = []
retainedValues.push(99)

let retainedProbe: GcProbe = new GcProbe(123)
let retainedFloats: Float32Array = new Float32Array([3.5, 4.5])

let index: number = 0
while (index < 50000) {
    createTemporaryResources()
    index++
}

console.log('automatic GC ok', retainedText, retainedValues[0], retainedProbe.value, retainedFloats[0], retainedFloats[1])
