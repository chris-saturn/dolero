/**
 * DoleroWallet type definitions
 * 
 * DoleroWallet is a server-managed Solana wallet created for each player.
 * It enables seamless in-game transactions without constant wallet popups.
 */

export interface DoleroWallet {
  id?: number; // Database ID (optional, auto-generated)
  mainWalletPublicKey: string; // Player's login wallet (their personal wallet)
  doleroPublicKey: string; // Generated doleroWallet public key
  doleroPrivateKey: string; // Generated doleroWallet private key (NOT encrypted yet)
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateDoleroWalletData {
  mainWalletPublicKey: string;
  doleroPublicKey: string;
  doleroPrivateKey: string;
}



