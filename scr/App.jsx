import { useState } from 'react'
import './App.css'

const INTEGRATOR_ID = 'int_d47760638a531b8f8e853500'

function App() {
  const [privateMode, setPrivateMode] = useState(true)
  const [payAmount, setPayAmount] = useState('')
  const [receiveAmount, setReceiveAmount] = useState('')
  const [recipient, setRecipient] = useState('')

  return (
    <div className="app">
      <header className="header">
        <div className="logo">🦊 foxyswap</div>
        <button className="connect-btn">Connect wallet</button>
      </header>

      <div className="private-bar">
        <span>TRADE TOKENS</span>
        <button 
          className={`private-toggle ${privateMode ? 'on' : ''}`}
          onClick={() => setPrivateMode(!privateMode)}
        >
          🔒 PRIVATE {privateMode ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="card">
        <div className="label">PAY</div>
        <div className="row">
          <input 
            type="number" 
            className="amount" 
            placeholder="0" 
            value={payAmount}
            onChange={(e) => setPayAmount(e.target.value)}
          />
          <button className="token-btn">USDC ▾</button>
        </div>
      </div>

      <div className="arrow">↕</div>

      <div className="card">
        <div className="label">RECEIVE</div>
        <div className="row">
          <input 
            type="text" 
            className="amount" 
            placeholder="0" 
            value={receiveAmount}
            readOnly
          />
          <button className="token-btn">USDC ▾</button>
        </div>
      </div>

      <div className="card">
        <div className="label">RECIPIENT</div>
        <input 
          type="text" 
          className="recipient" 
          placeholder="Paste your wallet address"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
        />
      </div>

      <button className="swap-btn">
        {privateMode ? 'Hacer Swap Privado' : 'Hacer Swap'}
      </button>

      <p className="footer">© 2026 FOXYCENTER · Integrator: {INTEGRATOR_ID.slice(0, 12)}...</p>
    </div>
  )
}

export default App
