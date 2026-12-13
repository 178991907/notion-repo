import { signPlaybackToken, verifyPlaybackToken } from '@/lib/course/playbackToken'

describe('课程播放令牌', () => {
  const payload = { username: 'student1', courseId: 'phonics-l1', postId: 'post-1' }

  it('签发后可验证，载荷绑定账号/课程/节次且不含 video_block_id', () => {
    const token = signPlaybackToken(payload)
    const verified = verifyPlaybackToken(token)
    expect(verified.sub).toBe('student1')
    expect(verified.courseId).toBe('phonics-l1')
    expect(verified.postId).toBe('post-1')
    expect(verified.vb).toBeUndefined()
    expect(token).not.toContain('video')
  })

  it('篡改载荷或签名验证失败', () => {
    const token = signPlaybackToken(payload)
    const [body, sig] = token.split('.')
    const tamperedBody = Buffer.from(
      JSON.stringify({ ...payload, sub: 'attacker', exp: 9999999999 })
    )
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    expect(verifyPlaybackToken(`${tamperedBody}.${sig}`)).toBeNull()
    expect(verifyPlaybackToken(`${body}.invalidsignature`)).toBeNull()
    expect(verifyPlaybackToken('not-a-token')).toBeNull()
    expect(verifyPlaybackToken('')).toBeNull()
  })

  it('过期令牌验证失败', () => {
    const token = signPlaybackToken(payload, -10)
    expect(verifyPlaybackToken(token)).toBeNull()
  })
})
