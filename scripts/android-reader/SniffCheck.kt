// Local test only. Connect AOSP format probes to the unchanged Kotlin reader.
// Media bytes are generated in the plugin workspace. No network or device IO.
package org.feoearth.coda

import java.io.DataOutputStream
import java.io.File
import kotlin.system.exitProcess

private enum class Mode { Control, Original, KeepPrefix }

private fun compare(binary: String, file: File, mode: Mode): Boolean {
    val data = file.readBytes()
    val prefix = data.copyOf(4096)
    val process = ProcessBuilder(binary, mode.name).redirectError(ProcessBuilder.Redirect.INHERIT).start()
    try {
        val deadline = System.nanoTime() + 6_000_000_000L
        val reader = BoundedAudioRangeReader(prefix, data.size.toLong(), deadline) { start, end ->
            data.copyOfRange(start.toInt(), end.toInt() + 1)
        }
        val input = process.inputStream.bufferedReader()
        val output = DataOutputStream(process.outputStream)
        val buffer = ByteArray(4096)
        var identifying = false
        var missedHead = false
        while (true) {
            val line = checkNotNull(input.readLine())
            if (line == "identify") {
                identifying = true
                continue
            }
            if (line.startsWith("result ")) {
                check(identifying && process.waitFor() == 0 && System.nanoTime() < deadline)
                val (header, mp4, ebml) = line.split(' ').drop(1).map { it == "1" }
                val expected = if (file.extension == "webm") ebml && !mp4 else mp4 && !ebml
                val readable = header && expected
                println(listOf(file.name, mode, "ranges=" + reader.rangeRequests, "bytes=" + reader.fetchedBytes,
                    "exhausted=" + reader.budgetExhausted, "headMiss=$missedHead", "readable=$readable").joinToString(" "))
                if (!readable) check(mode == Mode.Original && reader.budgetExhausted && missedHead)
                return readable
            }
            val (position, length) = line.split(' ').map { it.toInt() }
            check(position >= 0 && length in 1..buffer.size)
            // Only this control can reuse the already supplied first 4 KiB.
            val count = if (mode == Mode.KeepPrefix && position < prefix.size) {
                minOf(length, prefix.size - position).also { prefix.copyInto(buffer, 0, position, position + it) }
            } else reader.readAt(position.toLong(), buffer, 0, length)
            if (identifying && position < prefix.size && count < 0) missedHead = true
            output.writeInt(count)
            if (count > 0) {
                check(buffer.copyOf(count).contentEquals(data.copyOfRange(position, position + count)))
                output.write(buffer, 0, count)
            }
            output.flush()
        }
    } finally {
        process.destroyForcibly()
    }
}

fun main(args: Array<String>) {
    require(args.size == 4)
    var failures = 0
    for (path in args.drop(1)) {
        val file = File(path)
        check(compare(args[0], file, Mode.Control))
        if (!compare(args[0], file, Mode.Original)) failures++
        check(compare(args[0], file, Mode.KeepPrefix))
    }
    println("Unreadable headers after MP3 scan with original reader: " + failures + "/" + (args.size - 1))
    if (failures > 0) exitProcess(2)
}
