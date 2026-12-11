import './styles.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { WorkspaceDesign } from './design/WorkspaceDesign'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorkspaceDesign>
      <App />
    </WorkspaceDesign>
  </StrictMode>
)
