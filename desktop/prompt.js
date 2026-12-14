async function initialize() {
  const { mode, sources } = await window.hnnsharePrompt.options()
  const capture = mode === 'capture'
  const invite = document.querySelector('#invite')
  const options = document.querySelector('#sources')
  const accept = document.querySelector('#accept')
  const error = document.querySelector('#error')
  let selection
  let selectedButton
  document.querySelector('#heading').textContent = capture ? '공유할 앱 선택' : '초대 링크로 입장'
  document.querySelector('#description').textContent = capture
    ? (sources.length ? '선택한 창의 화면과 앱 소리를 공유해요.' : '공유할 앱 창을 열고 다시 시도해 주세요.')
    : '받은 HNNShare 초대 링크 또는 방 코드를 붙여넣으세요.'
  accept.textContent = capture ? '공유 시작' : '방 열기'

  if (capture) {
    for (const source of sources) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = source.name
      button.setAttribute('aria-pressed', 'false')
      button.addEventListener('click', () => {
        selectedButton?.setAttribute('aria-pressed', 'false')
        selection = source.id
        selectedButton = button
        button.setAttribute('aria-pressed', 'true')
        accept.disabled = false
      })
      options.append(button)
    }
    options.querySelector('button')?.focus()
  } else {
    invite.hidden = false
    invite.focus()
    invite.addEventListener('input', () => {
      error.hidden = true
      accept.disabled = !invite.value.trim()
    })
  }

  document.querySelector('#form').addEventListener('submit', async event => {
    event.preventDefault()
    if (accept.disabled) return
    accept.disabled = true
    if (await window.hnnsharePrompt.submit(capture ? selection : invite.value)) return
    error.textContent = '선택한 값을 확인해 주세요.'
    error.hidden = false
    accept.disabled = false
  })
  const cancel = () => { void window.hnnsharePrompt.submit(null) }
  document.querySelector('#cancel').addEventListener('click', cancel)
  document.addEventListener('keydown', event => { if (event.key === 'Escape') cancel() })
}
void initialize()
