import { count } from "drizzle-orm";
import { db, pool } from "./index";
import {
  cafeSettings,
  menuCategories,
  menuItemModifierGroups,
  menuItems,
  modifierGroups,
  modifierOptions,
} from "./schema";

export async function seedDatabase(): Promise<void> {
  const [{ value: existingCategories }] = await db
    .select({ value: count() })
    .from(menuCategories);

  if (existingCategories > 0) {
    console.log("Database already seeded. Skipping...");
    return;
  }

  await db.transaction(async (tx) => {
    // 1. Cafe Settings (IDR, 10% PB1 Tax, 5% Service Charge)
    await tx
      .insert(cafeSettings)
      .values({
        id: 1,
        cafeName: "Qimatu Coffee & Eatery",
        address: "Jl. Kemang Raya No. 88, Jakarta Selatan",
        phone: "+62 21 555 0199",
        currencyCode: "IDR",
        taxRateBps: 1000, // 10%
        serviceChargeBps: 500, // 5%
        receiptFooterText: "Terima kasih telah berkunjung ke Qimatu!\nSelamat menikmati pesanan Anda.",
      })
      .onConflictDoNothing();

    // 2. Modifier Groups & Options (Exact same data as qimatu-backend)
    const [tempGroup, sugarGroup, iceGroup, milkGroup, coffeeExtraGroup, spiceGroup] = await tx
      .insert(modifierGroups)
      .values([
        {
          name: "Temperature",
          selectionType: "SINGLE",
          isRequired: true,
          minSelections: 1,
          maxSelections: 1,
        },
        {
          name: "Sugar Level",
          selectionType: "SINGLE",
          isRequired: true,
          minSelections: 1,
          maxSelections: 1,
        },
        {
          name: "Ice Level",
          selectionType: "SINGLE",
          isRequired: false,
          minSelections: 0,
          maxSelections: 1,
        },
        {
          name: "Milk Choice",
          selectionType: "SINGLE",
          isRequired: true,
          minSelections: 1,
          maxSelections: 1,
        },
        {
          name: "Coffee Add-Ons",
          selectionType: "MULTIPLE",
          isRequired: false,
          minSelections: 0,
          maxSelections: 3,
        },
        {
          name: "Spice Level",
          selectionType: "SINGLE",
          isRequired: true,
          minSelections: 1,
          maxSelections: 1,
        },
      ])
      .returning();

    await tx.insert(modifierOptions).values([
      // Temperature
      { groupId: tempGroup.id, name: "Iced", priceDelta: 0, isDefault: true, sortOrder: 1 },
      { groupId: tempGroup.id, name: "Hot", priceDelta: 0, isDefault: false, sortOrder: 2 },
      // Sugar Level
      { groupId: sugarGroup.id, name: "Normal Sugar (100%)", priceDelta: 0, isDefault: true, sortOrder: 1 },
      { groupId: sugarGroup.id, name: "Less Sugar (50%)", priceDelta: 0, isDefault: false, sortOrder: 2 },
      { groupId: sugarGroup.id, name: "No Sugar (0%)", priceDelta: 0, isDefault: false, sortOrder: 3 },
      // Ice Level
      { groupId: iceGroup.id, name: "Normal Ice", priceDelta: 0, isDefault: true, sortOrder: 1 },
      { groupId: iceGroup.id, name: "Less Ice", priceDelta: 0, isDefault: false, sortOrder: 2 },
      { groupId: iceGroup.id, name: "No Ice", priceDelta: 0, isDefault: false, sortOrder: 3 },
      // Milk Choice
      { groupId: milkGroup.id, name: "Fresh Milk", priceDelta: 0, isDefault: true, sortOrder: 1 },
      { groupId: milkGroup.id, name: "Oat Milk", priceDelta: 10000, isDefault: false, sortOrder: 2 },
      { groupId: milkGroup.id, name: "Almond Milk", priceDelta: 10000, isDefault: false, sortOrder: 3 },
      { groupId: milkGroup.id, name: "Soy Milk", priceDelta: 8000, isDefault: false, sortOrder: 4 },
      // Coffee Add-Ons
      { groupId: coffeeExtraGroup.id, name: "Extra Espresso Shot", priceDelta: 8000, isDefault: false, sortOrder: 1 },
      { groupId: coffeeExtraGroup.id, name: "Vanilla Syrup", priceDelta: 6000, isDefault: false, sortOrder: 2 },
      { groupId: coffeeExtraGroup.id, name: "Caramel Drizzle", priceDelta: 6000, isDefault: false, sortOrder: 3 },
      { groupId: coffeeExtraGroup.id, name: "Whipped Cream", priceDelta: 7000, isDefault: false, sortOrder: 4 },
      // Spice Level
      { groupId: spiceGroup.id, name: "Not Spicy", priceDelta: 0, isDefault: true, sortOrder: 1 },
      { groupId: spiceGroup.id, name: "Medium Spicy", priceDelta: 0, isDefault: false, sortOrder: 2 },
      { groupId: spiceGroup.id, name: "Extra Spicy", priceDelta: 2000, isDefault: false, sortOrder: 3 },
    ]);

    // 3. Menu Categories
    const [catCoffee, catNonCoffee, catPastry, catMains] = await tx
      .insert(menuCategories)
      .values([
        { name: "Espresso Bar", slug: "espresso-bar", description: "House-roasted specialty coffee", sortOrder: 1 },
        { name: "Non-Coffee", slug: "non-coffee", description: "Artisan tea, matcha & refreshers", sortOrder: 2 },
        { name: "Bakery & Pastry", slug: "bakery-pastry", description: "Baked fresh every morning", sortOrder: 3 },
        { name: "All-Day Mains", slug: "all-day-mains", description: "Hearty cafe plates & comfort food", sortOrder: 4 },
      ])
      .returning();

    // 4. Menu Items (Exact same IDR menu from qimatu-backend)
    const [
      spanishLatte,
      arenLatte,
      americano,
      matchaLatte,
      lycheeTea,
      croissant,
      burntCheesecake,
      chickenKatsu,
      trufflePasta,
      skilletBreakfast,
    ] = await tx
      .insert(menuItems)
      .values([
        {
          categoryId: catCoffee.id,
          sku: "ESP-01",
          name: "Qimatu Spanish Latte",
          description: "Double ristretto with condensed milk and velvety steamed milk",
          basePrice: 38000,
          prepTimeMinutes: 5,
          availableForDineIn: true,
          availableForTakeaway: true,
          sortOrder: 1,
        },
        {
          categoryId: catCoffee.id,
          sku: "ESP-02",
          name: "Kopi Susu Gula Aren",
          description: "House espresso blend with organic palm sugar and creamy milk",
          basePrice: 32000,
          prepTimeMinutes: 4,
          availableForDineIn: true,
          availableForTakeaway: true,
          sortOrder: 2,
        },
        {
          categoryId: catCoffee.id,
          sku: "ESP-03",
          name: "Classic Americano",
          description: "Double-shot single-origin espresso over filtered water",
          basePrice: 28000,
          prepTimeMinutes: 3,
          availableForDineIn: true,
          availableForTakeaway: true,
          sortOrder: 3,
        },
        {
          categoryId: catNonCoffee.id,
          sku: "NCF-01",
          name: "Uji Matcha Latte",
          description: "Ceremonial-grade Uji matcha whisked with milk",
          basePrice: 40000,
          prepTimeMinutes: 5,
          availableForDineIn: true,
          availableForTakeaway: true,
          sortOrder: 1,
        },
        {
          categoryId: catNonCoffee.id,
          sku: "NCF-02",
          name: "Sparkling Lychee Tea",
          description: "Cold-brewed jasmine tea with whole lychees and mint",
          basePrice: 32000,
          prepTimeMinutes: 4,
          availableForDineIn: true,
          availableForTakeaway: true,
          sortOrder: 2,
        },
        {
          categoryId: catPastry.id,
          sku: "PST-01",
          name: "Almond Butter Croissant",
          description: "Flaky French butter croissant filled with toasted almond frangipane",
          basePrice: 35000,
          prepTimeMinutes: 4,
          availableForDineIn: true,
          availableForTakeaway: true,
          sortOrder: 1,
        },
        {
          categoryId: catPastry.id,
          sku: "PST-02",
          name: "Basque Burnt Cheesecake",
          description: "Caramelized crust with a creamy vanilla-bean center (Dine-in plating)",
          basePrice: 48000,
          prepTimeMinutes: 5,
          availableForDineIn: true,
          availableForTakeaway: false,
          sortOrder: 2,
        },
        {
          categoryId: catMains.id,
          sku: "MNS-01",
          name: "Chicken Katsu Don",
          description: "Crispy panko chicken over warm Japanese rice with house sambal matah or teriyaki",
          basePrice: 58000,
          prepTimeMinutes: 12,
          availableForDineIn: true,
          availableForTakeaway: true,
          sortOrder: 1,
        },
        {
          categoryId: catMains.id,
          sku: "MNS-02",
          name: "Truffle Mushroom Aglio Olio",
          description: "Al dente spaghetti tossed with shiitake, garlic confit, parmesan, and truffle oil",
          basePrice: 65000,
          prepTimeMinutes: 14,
          availableForDineIn: true,
          availableForTakeaway: true,
          sortOrder: 2,
        },
        {
          categoryId: catMains.id,
          sku: "MNS-03",
          name: "Sizzling Big Breakfast Skillet",
          description: "Cast-iron skillet with sourdough, poached eggs, beef sausage & roasted tomatoes (Dine-in only)",
          basePrice: 78000,
          prepTimeMinutes: 15,
          availableForDineIn: true,
          availableForTakeaway: false,
          sortOrder: 3,
        },
      ])
      .returning();

    // 5. Attach Modifier Groups to Menu Items
    await tx.insert(menuItemModifierGroups).values([
      { menuItemId: spanishLatte.id, modifierGroupId: tempGroup.id, sortOrder: 1 },
      { menuItemId: spanishLatte.id, modifierGroupId: sugarGroup.id, sortOrder: 2 },
      { menuItemId: spanishLatte.id, modifierGroupId: iceGroup.id, sortOrder: 3 },
      { menuItemId: spanishLatte.id, modifierGroupId: milkGroup.id, sortOrder: 4 },
      { menuItemId: spanishLatte.id, modifierGroupId: coffeeExtraGroup.id, sortOrder: 5 },

      { menuItemId: arenLatte.id, modifierGroupId: tempGroup.id, sortOrder: 1 },
      { menuItemId: arenLatte.id, modifierGroupId: sugarGroup.id, sortOrder: 2 },
      { menuItemId: arenLatte.id, modifierGroupId: iceGroup.id, sortOrder: 3 },
      { menuItemId: arenLatte.id, modifierGroupId: milkGroup.id, sortOrder: 4 },
      { menuItemId: arenLatte.id, modifierGroupId: coffeeExtraGroup.id, sortOrder: 5 },

      { menuItemId: americano.id, modifierGroupId: tempGroup.id, sortOrder: 1 },
      { menuItemId: americano.id, modifierGroupId: sugarGroup.id, sortOrder: 2 },
      { menuItemId: americano.id, modifierGroupId: iceGroup.id, sortOrder: 3 },
      { menuItemId: americano.id, modifierGroupId: coffeeExtraGroup.id, sortOrder: 4 },

      { menuItemId: matchaLatte.id, modifierGroupId: tempGroup.id, sortOrder: 1 },
      { menuItemId: matchaLatte.id, modifierGroupId: sugarGroup.id, sortOrder: 2 },
      { menuItemId: matchaLatte.id, modifierGroupId: iceGroup.id, sortOrder: 3 },
      { menuItemId: matchaLatte.id, modifierGroupId: milkGroup.id, sortOrder: 4 },

      { menuItemId: lycheeTea.id, modifierGroupId: sugarGroup.id, sortOrder: 1 },
      { menuItemId: lycheeTea.id, modifierGroupId: iceGroup.id, sortOrder: 2 },

      { menuItemId: chickenKatsu.id, modifierGroupId: spiceGroup.id, sortOrder: 1 },
      { menuItemId: trufflePasta.id, modifierGroupId: spiceGroup.id, sortOrder: 1 },
    ]);

    void croissant;
    void burntCheesecake;
    void skilletBreakfast;
  });

  console.log("Qimatu QR-Code database seeded successfully!");
}

if (require.main === module) {
  seedDatabase()
    .catch((err) => {
      console.error("Failed to seed database:", err);
      process.exit(1);
    })
    .finally(async () => {
      await pool.end();
    });
}
