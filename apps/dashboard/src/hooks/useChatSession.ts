import { useEffect, useState } from 'react'
import {
  ensureChatSession,
  getChatSessionRemainingMs,
  isChatSessionActive,
  isChatSessionExpired,
} from '../session'

export function useChatSession() {
  const [active, setActive] = useState(isChatSessionActive)
  const [remainingMs, setRemainingMs] = useState(getChatSessionRemainingMs)
  const [expired, setExpired] = useState(isChatSessionExpired)

  useEffect(() => {
    ensureChatSession()
    const tick = () => {
      setActive(isChatSessionActive())
      setRemainingMs(getChatSessionRemainingMs())
      setExpired(isChatSessionExpired())
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [])

  return { active, remainingMs, expired }
}
