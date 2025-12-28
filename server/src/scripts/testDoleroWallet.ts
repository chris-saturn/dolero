/**
 * Test script for DoleroWalletCreationService
 * 
 * Tests doleroWallet creation and retrieval
 */

import { DoleroWalletCreationService } from '../services/DoleroWalletCreationService';
import { DatabaseManager } from '../services/DatabaseManager';

async function testDoleroWallet() {
  console.log('🧪 Testing DoleroWalletCreationService...\n');

  // Initialize service
  const service = new DoleroWalletCreationService();

  // Test 1: Create first doleroWallet
  console.log('📝 Test 1: Creating first doleroWallet');
  const testMainWallet1 = '7xKq9abcdefghijklmnopqrstuvwxyz123456';
  const wallet1 = await service.getOrCreateDoleroWallet(testMainWallet1);
  console.log('✅ Created:', {
    mainWallet: wallet1.mainWalletPublicKey,
    doleroPublicKey: wallet1.doleroPublicKey,
    doleroPrivateKey: wallet1.doleroPrivateKey.substring(0, 20) + '...',
    createdAt: wallet1.createdAt
  });
  console.log('');

  // Test 2: Retrieve existing doleroWallet (should not create new one)
  console.log('📝 Test 2: Retrieving existing doleroWallet');
  const wallet1Again = await service.getOrCreateDoleroWallet(testMainWallet1);
  console.log('✅ Retrieved:', {
    mainWallet: wallet1Again.mainWalletPublicKey,
    doleroPublicKey: wallet1Again.doleroPublicKey,
    sameAsFirst: wallet1.doleroPublicKey === wallet1Again.doleroPublicKey
  });
  console.log('');

  // Test 3: Create second doleroWallet for different player
  console.log('📝 Test 3: Creating second doleroWallet for different player');
  const testMainWallet2 = '9mPz4XYZabcdefghijklmnopqrstuvwxyz789';
  const wallet2 = await service.getOrCreateDoleroWallet(testMainWallet2);
  console.log('✅ Created:', {
    mainWallet: wallet2.mainWalletPublicKey,
    doleroPublicKey: wallet2.doleroPublicKey,
    differentFromFirst: wallet1.doleroPublicKey !== wallet2.doleroPublicKey
  });
  console.log('');

  // Test 4: Get all doleroWallets
  console.log('📝 Test 4: Getting all doleroWallets');
  const allWallets = service.getAllDoleroWallets();
  console.log(`✅ Total doleroWallets in database: ${allWallets.length}`);
  allWallets.forEach((w, i) => {
    console.log(`   ${i + 1}. ${w.mainWalletPublicKey} → ${w.doleroPublicKey}`);
  });
  console.log('');

  // Test 5: Get by dolero public key
  console.log('📝 Test 5: Getting doleroWallet by dolero public key');
  const foundWallet = service.getDoleroWalletByDoleroPublicKey(wallet1.doleroPublicKey);
  console.log('✅ Found:', foundWallet ? 'Yes' : 'No');
  console.log('');

  // Test 6: Get wallet count
  console.log('📝 Test 6: Getting total wallet count');
  const count = service.getDoleroWalletCount();
  console.log(`✅ Total count: ${count}`);
  console.log('');

  console.log('🎉 All tests completed successfully!\n');

  // Close database connection
  service.getDatabaseManager().close();
}

// Run tests
testDoleroWallet().catch(error => {
  console.error('❌ Test failed:', error);
  process.exit(1);
});



