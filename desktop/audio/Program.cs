using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using NAudio.CoreAudioApi;
using NAudio.Wave;

if (args.Length != 2 ||
    !long.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out var handle) ||
    !int.TryParse(args[1], NumberStyles.None, CultureInfo.InvariantCulture, out var parentId) ||
    handle <= 0 || parentId <= 0 || !OperatingSystem.IsWindowsVersionAtLeast(10, 0, 19041))
{
    Console.Error.WriteLine("UNAVAILABLE");
    return 1;
}

var window = new IntPtr(handle);
var process = WindowProcess(window);
if (process == 0)
{
    Console.Error.WriteLine("WINDOW_CLOSED");
    return 1;
}

try
{
    using var sender = Process.GetProcessById(parentId);
    _ = sender.SafeHandle;
    if (sender.HasExited) return 1;
    using var output = Console.OpenStandardOutput();
    await using var recorder = await new WasapiRecorderBuilder()
        .WithProcessLoopback(process, ProcessLoopbackMode.IncludeTargetProcessTree)
        .WithFormat(WaveFormat.CreateIeeeFloatWaveFormat(44100, 2))
        .BuildAsync();

    var stopped = new TaskCompletionSource<Exception?>(TaskCreationOptions.RunContinuationsAsynchronously);
    recorder.RecordingStopped += (_, evt) => stopped.TrySetResult(evt.Exception);
    recorder.DataAvailable += (samples, _, _, _) => output.Write(samples);
    recorder.StartRecording();
    Console.Error.WriteLine("READY");

    while (!sender.HasExited && WindowProcess(window) == process && !stopped.Task.IsCompleted)
        await Task.WhenAny(stopped.Task, Task.Delay(250));

    if (stopped.Task.IsCompleted && await stopped.Task is { } failure)
        throw failure;
    return 0;
}
catch (Exception ex)
{
    Console.Error.WriteLine($"AUDIO_ERROR {ex.HResult:X8}");
    return 1;
}

static uint WindowProcess(IntPtr window)
{
    NativeMethods.GetWindowThreadProcessId(window, out var process);
    return process;
}

static class NativeMethods
{
    [DllImport("user32.dll")]
    internal static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
}
