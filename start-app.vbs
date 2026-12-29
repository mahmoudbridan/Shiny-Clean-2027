Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = dir

cmdCheck = "cmd /c netstat -ano | findstr :3000 | findstr LISTENING"
running = (shell.Run(cmdCheck, 0, True) = 0)
If Not running Then
  shell.Run "cmd /c node --no-warnings server.mjs", 0, False
  WScript.Sleep 1500
End If

On Error Resume Next
shell.Run "chrome --app=http://localhost:3000", 1, False
If Err.Number <> 0 Then
  Err.Clear
  shell.Run "http://localhost:3000", 1, False
End If
