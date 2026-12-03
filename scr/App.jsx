import { useState } from 'react'
import './App.css'

function App() {
  const [privateMode, setPrivateMode] = useState(false)

  return (
    <div className="App" style={{ padding: '20px', textAlign: 'center', background: '#111', color: '#fff', minHeight: '100vh' }}>
      <h1>🦊 FoxySwap</h1>
      <p>Swap de criptomonedas</p>
      
      <div style={{ margin: '20px 0' }}>
        <label>
          Modo privado: 
          <input 
            type="checkbox" 
            checked={privateMode} 
            onChange={(e) => setPrivateMode(e.target.checked)} 
          />
        </label>
      </div>

      <div style={{ margin: '20px 0' }}>
        <input type="text" placeholder="Cantidad" style={{ padding: '10px', margin: '5px' }} />
        <select style={{ padding: '10px', margin: '5px' }}>
          <option>BTC</option>
          <option>ETH</option>
          <option>USDT</option>
        </select>
      </div>

      <div style={{ margin: '20px 0' }}>
        <input type="text" placeholder="Recibirás" style={{ padding: '10px', margin: '5px' }} />
        <select style={{ padding: '10px', margin: '5px' }}>
          <option>ETH</option>
          <option>BTC</option>
          <option>USDT</option>
        </select>
      </div>

      <button style={{ padding: '10px 20px', background: '#ff6b35', color: '#fff', border: 'none', borderRadius: '5px' }}>
        Conectar Wallet
      </button>
    </div>
  )
}

export default App
