package org.duckdns.hnnshare.mobile

import androidx.annotation.StringRes
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject

internal class RoomApi {
    // LiveKit uses this client for the signaling handshake. Its ws/wss requests are
    // represented as HTTP(S) URLs by OkHttp.
    val client: OkHttpClient = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .addInterceptor { chain ->
            val request = chain.request()
            val url = request.url
            if (!url.isHttps || url.host != SHARE_HOST || url.port != 443 ||
                url.username.isNotEmpty() || url.password.isNotEmpty()
            ) {
                throw IOException("Unexpected HNNShare endpoint")
            }
            chain.proceed(request)
        }
        .build()

    suspend fun join(code: String, name: String): RoomCredentials =
        suspendCancellableCoroutine { continuation ->
            val payload = JSONObject().put("name", name).toString()
            val request = Request.Builder()
                .url("$SHARE_ORIGIN/api/rooms/$code/join")
                .header("Origin", SHARE_ORIGIN)
                .post(payload.toRequestBody(JSON))
                .build()
            val call = client.newCall(request)
            call.timeout().timeout(12, TimeUnit.SECONDS)
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    continuation.resumeWithException(e)
                }

                override fun onResponse(call: Call, response: Response) {
                    val credentials = runCatching {
                        response.use {
                            if (it.code == 404) throw JoinException(R.string.room_missing)
                            if (!it.isSuccessful) throw JoinException(R.string.join_failed)
                            val body = JSONObject(it.body?.string().orEmpty())
                            val room = body.getJSONObject("room")
                            val url = canonicalSignalUrl(body.getString("url"))
                                ?: throw JoinException(R.string.join_failed)
                            val token = body.getString("token")
                            if (room.getString("code") != code || token.isBlank()) {
                                throw JoinException(R.string.join_failed)
                            }
                            RoomCredentials(url, token, room.getString("title"))
                        }
                    }
                    continuation.resumeWith(credentials)
                }
            })
        }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
    }
}

internal class RoomCredentials(val url: String, val token: String, val title: String)

internal class JoinException(@get:StringRes val messageRes: Int) : IOException()
