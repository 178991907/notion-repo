import { hasAccessLevel, normalizeMemberLevel } from '@/lib/member/auth'
import { canWatchCourse, normalizeIncludedLevel, redeemWithStore } from '@/lib/course/entitlement'
import { normalizeCourseProperties, scrubVideoBlockIdFromBlockMap } from '@/lib/course/courseProperties'

describe('会员等级权重（Normal 学员不得获得 VIP 权重）', () => {
  it('Normal / 未知 / 缺失等级权重为 0', () => {
    expect(normalizeMemberLevel('Normal')).toBe('Normal')
    expect(normalizeMemberLevel('')).toBe('Normal')
    expect(normalizeMemberLevel(undefined)).toBe('Normal')
    expect(normalizeMemberLevel('whatever')).toBe('Normal')
    expect(hasAccessLevel('Normal', 'VIP')).toBe(false)
    expect(hasAccessLevel(undefined, 'VIP')).toBe(false)
    expect(hasAccessLevel(null, 'SVIP')).toBe(false)
  })

  it('VIP / SVIP 权重保持不变', () => {
    expect(hasAccessLevel('VIP', 'VIP')).toBe(true)
    expect(hasAccessLevel('VIP', 'SVIP')).toBe(false)
    expect(hasAccessLevel('SVIP', 'VIP')).toBe(true)
    expect(hasAccessLevel('SVIP', 'SVIP')).toBe(true)
    expect(hasAccessLevel('VIP', null)).toBe(true)
  })
})

describe('canWatchCourse 课程独立授权判定', () => {
  const course = { courseId: 'phonics-l1', includedLevel: null, trial: false }
  const normal = { username: 'student1', level: 'Normal', status: 'Active', expireDate: null }
  const vip = { username: 'vip1', level: 'VIP', status: 'Active', expireDate: null }
  const svip = { username: 'svip1', level: 'SVIP', status: 'Active', expireDate: null }

  it('单独售卖课程：VIP/SVIP 无授权也不能看', () => {
    expect(canWatchCourse({ member: vip, course, grants: [] })).toEqual({
      allowed: false,
      reason: 'no_entitlement'
    })
    expect(canWatchCourse({ member: svip, course, grants: [] }).allowed).toBe(false)
  })

  it('普通学员凭单独授权可看', () => {
    const grants = [{ courseId: 'phonics-l1', status: 'Active', expireDate: null }]
    expect(canWatchCourse({ member: normal, course, grants })).toEqual({
      allowed: true,
      reason: 'grant'
    })
  })

  it('授权过期 / 已撤销不可看', () => {
    const expired = [{ courseId: 'phonics-l1', status: 'Active', expireDate: '2020-01-01' }]
    expect(canWatchCourse({ member: normal, course, grants: expired }).reason).toBe('grant_expired')
    const revoked = [{ courseId: 'phonics-l1', status: 'Revoked', expireDate: null }]
    expect(canWatchCourse({ member: normal, course, grants: revoked }).allowed).toBe(false)
  })

  it('会员免费课程：等级达标可看，未达标不可看', () => {
    const vipCourse = { ...course, includedLevel: 'VIP' }
    expect(canWatchCourse({ member: vip, course: vipCourse, grants: [] }).reason).toBe('member_included')
    expect(canWatchCourse({ member: svip, course: vipCourse, grants: [] }).allowed).toBe(true)
    expect(canWatchCourse({ member: normal, course: vipCourse, grants: [] }).allowed).toBe(false)

    const svipCourse = { ...course, includedLevel: 'SVIP' }
    expect(canWatchCourse({ member: vip, course: svipCourse, grants: [] }).allowed).toBe(false)
    expect(canWatchCourse({ member: svip, course: svipCourse, grants: [] }).allowed).toBe(true)
  })

  it('会员到期后会员免费失效，但单独授权仍有效', () => {
    const expiredVip = { ...vip, expireDate: '2020-01-01' }
    const vipCourse = { ...course, includedLevel: 'VIP' }
    expect(canWatchCourse({ member: expiredVip, course: vipCourse, grants: [] }).reason).toBe('member_expired')
    const grants = [{ courseId: 'phonics-l1', status: 'Active', expireDate: null }]
    expect(canWatchCourse({ member: expiredVip, course: vipCourse, grants }).allowed).toBe(true)
  })

  it('未登录不可看付费课，试看课可看', () => {
    expect(canWatchCourse({ member: null, course, grants: [] }).reason).toBe('not_logged_in')
    expect(canWatchCourse({ member: null, course: { ...course, trial: true }, grants: [] })).toEqual({
      allowed: true,
      reason: 'trial'
    })
  })

  it('账号禁用不可看；非课程文章返回 not_course', () => {
    const banned = { ...normal, status: 'Banned' }
    const grants = [{ courseId: 'phonics-l1', status: 'Active', expireDate: null }]
    expect(canWatchCourse({ member: banned, course, grants }).reason).toBe('account_disabled')
    expect(canWatchCourse({ member: normal, course: { courseId: '' }, grants }).reason).toBe('not_course')
  })

  it('included_level 规范化', () => {
    expect(normalizeIncludedLevel('无')).toBeNull()
    expect(normalizeIncludedLevel('')).toBeNull()
    expect(normalizeIncludedLevel('vip')).toBe('VIP')
    expect(normalizeIncludedLevel(['SVIP'])).toBe('SVIP')
  })
})

describe('redeemWithStore 一次性兑换码核销', () => {
  function makeStore() {
    const state = {
      code: { id: 'c1', code: 'TK-AAAA-BBBB-CCCC', courseId: 'phonics-l1', days: 365, status: 'Unused', usedBy: '' },
      grants: []
    }
    return {
      state,
      findCode: async code => (code === state.code.code ? { ...state.code } : null),
      findGrants: async (username, courseId) =>
        state.grants.filter(g => g.username === username && g.courseId === courseId),
      markCodeUsed: async (record, username) => {
        state.code.status = 'Used'
        state.code.usedBy = username
      },
      revertCodeUsed: async () => {
        state.code.status = 'Unused'
        state.code.usedBy = ''
      },
      createGrant: async grant => {
        const created = { id: 'g1', status: 'Active', ...grant }
        state.grants.push(created)
        return created
      }
    }
  }

  it('核销成功写授权，第二次核销被拒绝', async () => {
    const store = makeStore()
    const first = await redeemWithStore(store, { code: 'tk-aaaa-bbbb-cccc', username: 'student1' })
    expect(first.success).toBe(true)
    expect(first.courseId).toBe('phonics-l1')
    expect(first.expireDate).toBeTruthy()
    expect(store.state.grants).toHaveLength(1)

    const second = await redeemWithStore(store, { code: 'TK-AAAA-BBBB-CCCC', username: 'student2' })
    expect(second.success).toBe(false)
    expect(store.state.grants).toHaveLength(1)
  })

  it('无效码 / 已作废码被拒绝', async () => {
    const store = makeStore()
    expect((await redeemWithStore(store, { code: 'TK-XXXX', username: 's' })).success).toBe(false)
    store.state.code.status = 'Revoked'
    expect((await redeemWithStore(store, { code: store.state.code.code, username: 's' })).success).toBe(false)
  })

  it('已有有效授权时不重复核销', async () => {
    const store = makeStore()
    store.state.grants.push({
      username: 'student1',
      courseId: 'phonics-l1',
      status: 'Active',
      expireDate: null
    })
    const res = await redeemWithStore(store, { code: store.state.code.code, username: 'student1' })
    expect(res.success).toBe(false)
    expect(res.alreadyGranted).toBe(true)
    expect(store.state.code.status).toBe('Unused')
  })

  it('写授权失败时回滚兑换码', async () => {
    const store = makeStore()
    store.createGrant = async () => {
      throw new Error('notion down')
    }
    await expect(
      redeemWithStore(store, { code: store.state.code.code, username: 'student1' })
    ).rejects.toThrow('notion down')
    expect(store.state.code.status).toBe('Unused')
  })
})

describe('课程属性规范化不泄漏 video_block_id', () => {
  it('normalizeCourseProperties 删除 video_block_id 并输出展示字段', () => {
    const properties = {
      course_id: 'phonics-l1',
      included_level: ['VIP'],
      course_price: '¥299',
      trial: 'Yes',
      video_block_id: 'secret-block-id'
    }
    normalizeCourseProperties(properties)
    expect(properties.video_block_id).toBeUndefined()
    expect(properties.course_id).toBe('phonics-l1')
    expect(properties.included_level).toBe('VIP')
    expect(properties.trial).toBe(true)
    expect(properties.has_protected_video).toBe(true)
    expect(JSON.stringify(properties)).not.toContain('secret-block-id')
  })

  it('scrubVideoBlockIdFromBlockMap 清除块属性中的 video_block_id', () => {
    const blockMap = {
      block: {
        a: { value: { properties: { title: [['x']], video_block_id: [['secret']] } } },
        b: { value: { properties: { title: [['y']] } } }
      }
    }
    scrubVideoBlockIdFromBlockMap(blockMap)
    expect(JSON.stringify(blockMap)).not.toContain('secret')
  })
})
