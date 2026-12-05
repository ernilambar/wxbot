export interface Args {
    units: string
    prompt: string
    print: boolean
}

export function parse(argv: string[]): Args {
    let units = ""
    let print = false
    const positional: string[] = []

    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index]
        if (arg === "--") {
            positional.push(...argv.slice(index + 1))
            break
        }
        if (arg === "-p" || arg === "--print") {
            print = true
            continue
        }
        if (arg === "-u" || arg === "--units") {
            const value = argv[index + 1]
            if (value === undefined) {
                throw new Error(`flag needs an argument: '${arg.replace(/^-+/, "")}'`)
            }
            units = value
            index++
            continue
        }
        if (arg.startsWith("--units=")) {
            units = arg.slice("--units=".length)
            continue
        }
        if (arg.startsWith("-u=")) {
            units = arg.slice("-u=".length)
            continue
        }
        if (arg.startsWith("-") && arg !== "-") {
            throw new Error(`unknown flag: ${arg}`)
        }
        positional.push(arg)
    }

    if (positional.length > 1) {
        throw new Error("prompt must be supplied as a single quoted string")
    }
    if (units !== "" && units !== "metric" && units !== "imperial") {
        throw new Error(`invalid argument "${units}" for "-u, --units" flag: must be one of imperial, metric`)
    }

    return { units, prompt: positional[0] ?? "", print }
}
