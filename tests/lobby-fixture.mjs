export const testRoomPassword = 'test-room-password'

export async function seedLobbyProfile(page,name) {
  await page.addInitScript(nickname=>{
    const key='hnnshare-lobby-profile'
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({name:nickname,photo:''}))
  },name)
}

export async function createLobbyRoom(page,title,password=testRoomPassword) {
  await page.getByRole('link',{name:'방 만들기',exact:true}).click()
  await page.getByLabel('방 제목',{exact:true}).fill(title)
  await page.getByLabel('방 비밀번호',{exact:true}).fill(password)
  await page.getByRole('button',{name:'방 만들기',exact:true}).click()
  const invite=page.locator('#invite-link')
  await invite.waitFor()
  return invite.inputValue()
}
