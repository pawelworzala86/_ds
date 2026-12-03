import * as vscode from 'vscode'
import path from 'node:path'

export function activate(context){
    const adapterPath=path.join(context.extensionPath,'tools','dsDebugAdapter.js')
    const factory={
        createDebugAdapterDescriptor(session){
            return new vscode.DebugAdapterExecutable('node',[adapterPath],{
                cwd:session.workspaceFolder?.uri.fsPath??context.extensionPath
            })
        }
    }
    context.subscriptions.push(
        vscode.debug.registerDebugAdapterDescriptorFactory('ds',factory)
    )
}
