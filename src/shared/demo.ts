import type { Catalog, Company, Dish } from './catalog';

/**
 * The menu a fresh install starts with: a sample café, so the app is usable before the owner fills in
 * their own dishes. Photos are openly licensed (public/demo/credits.html) and get replaced by the owner's.
 */

type DishInput = Pick<Dish, 'id' | 'categoryId' | 'name' | 'price'> & Partial<Omit<Dish, 'id' | 'categoryId' | 'name' | 'price'>>;

const dish = (d: DishInput): Dish => ({
  description: undefined,
  photo: `/demo/${d.id}.webp`,
  weight: '',
  variants: [],
  addons: [],
  badges: [],
  available: true,
  hidden: false,
  ...d,
});

const cheese = { id: 'cheese', name: { ru: 'Двойной сыр', kk: 'Қос ірімшік' }, price: 500 };
const jalapeno = { id: 'jalapeno', name: { ru: 'Халапеньо', kk: 'Халапеньо' }, price: 300 };
const mushrooms = { id: 'mushrooms', name: { ru: 'Грибы', kk: 'Саңырауқұлақ' }, price: 400 };
const bacon = { id: 'bacon', name: { ru: 'Бекон', kk: 'Бекон' }, price: 500 };
const egg = { id: 'egg', name: { ru: 'Яйцо', kk: 'Жұмыртқа' }, price: 200 };
const sizes = (small: number, big: number) => [
  { id: 's30', name: { ru: '30 см', kk: '30 см' }, price: small },
  { id: 's40', name: { ru: '40 см', kk: '40 см' }, price: big },
];
const sauce = { id: 'sauce', name: { ru: 'Соус к шашлыку', kk: 'Кәуапқа тұздық' }, price: 300 };
const onion = { id: 'onion', name: { ru: 'Маринованный лук', kk: 'Маринадталған пияз' }, price: 200 };

export const demoCatalog: Catalog = {
  currency: '₸',
  categories: [
    { id: 'pizza', name: { ru: 'Пицца', kk: 'Пицца' } },
    { id: 'burgers', name: { ru: 'Бургеры', kk: 'Бургерлер' } },
    { id: 'shashlyk', name: { ru: 'Шашлык', kk: 'Шашлық' } },
    { id: 'national', name: { ru: 'Национальная кухня', kk: 'Ұлттық тағамдар' } },
    { id: 'salads', name: { ru: 'Салаты', kk: 'Салаттар' } },
    { id: 'drinks', name: { ru: 'Напитки', kk: 'Сусындар' } },
    { id: 'desserts', name: { ru: 'Десерты', kk: 'Десерттер' } },
  ],
  dishes: [
    dish({
      id: 'margarita',
      categoryId: 'pizza',
      name: { ru: 'Маргарита', kk: 'Маргарита' },
      description: { ru: 'Томатный соус, моцарелла, базилик', kk: 'Қызанақ тұздығы, моцарелла, райхан' },
      price: 2900,
      variants: sizes(2900, 3900),
      addons: [cheese, mushrooms, jalapeno],
      badges: ['hit'],
    }),
    dish({
      id: 'pepperoni',
      categoryId: 'pizza',
      name: { ru: 'Пепперони', kk: 'Пепперони' },
      description: { ru: 'Острая колбаса пепперони, моцарелла, томатный соус', kk: 'Ащы пепперони шұжығы, моцарелла, қызанақ тұздығы' },
      price: 3200,
      variants: sizes(3200, 4300),
      addons: [cheese, jalapeno],
      badges: ['spicy'],
    }),
    dish({
      id: 'four-cheese',
      categoryId: 'pizza',
      name: { ru: 'Четыре сыра', kk: 'Төрт ірімшік' },
      description: { ru: 'Моцарелла, пармезан, дорблю, чеддер, сливочный соус', kk: 'Моцарелла, пармезан, дорблю, чеддер, кілегейлі тұздық' },
      price: 3500,
      variants: sizes(3500, 4600),
      addons: [mushrooms],
    }),
    dish({
      id: 'classic-burger',
      categoryId: 'burgers',
      name: { ru: 'Классический бургер', kk: 'Классикалық бургер' },
      description: { ru: 'Говяжья котлета, томат, салат, маринованный огурец, фирменный соус', kk: 'Сиыр етінен котлет, қызанақ, салат, қияр, фирмалық тұздық' },
      price: 2400,
      weight: '320 г',
      addons: [{ ...cheese, name: { ru: 'Сыр чеддер', kk: 'Чеддер ірімшігі' }, price: 300 }, bacon, egg],
    }),
    dish({
      id: 'cheeseburger',
      categoryId: 'burgers',
      name: { ru: 'Двойной чизбургер', kk: 'Қос чизбургер' },
      description: { ru: 'Две говяжьи котлеты, два слоя чеддера, лук, соус', kk: 'Екі сиыр котлеті, екі қабат чеддер, пияз, тұздық' },
      price: 3200,
      weight: '400 г',
      addons: [bacon, jalapeno],
      badges: ['hit'],
    }),
    dish({
      id: 'chicken-burger',
      categoryId: 'burgers',
      name: { ru: 'Чикенбургер', kk: 'Тауық бургері' },
      description: { ru: 'Куриное филе в хрустящей панировке, салат, соус', kk: 'Қытырлақ тауық еті, салат, тұздық' },
      price: 2200,
      weight: '300 г',
      addons: [cheese, egg],
      available: false,
    }),
    dish({
      id: 'lamb-shashlyk',
      categoryId: 'shashlyk',
      name: { ru: 'Шашлык из баранины', kk: 'Қой етінен шашлық' },
      description: { ru: 'Маринованная баранина на углях, лук, лаваш', kk: 'Шоққа піскен маринадталған қой еті, пияз, лаваш' },
      price: 2800,
      weight: '200 г',
      addons: [sauce, onion],
      badges: ['hit'],
    }),
    dish({
      id: 'chicken-shashlyk',
      categoryId: 'shashlyk',
      name: { ru: 'Шашлык из курицы', kk: 'Тауық шашлығы' },
      description: { ru: 'Куриное бедро на углях, зелень, лаваш', kk: 'Шоққа піскен тауық еті, көк, лаваш' },
      price: 1900,
      weight: '200 г',
      addons: [sauce, onion],
    }),
    dish({
      id: 'beshbarmak',
      categoryId: 'national',
      name: { ru: 'Бешбармак', kk: 'Бешбармақ' },
      description: { ru: 'Отварная конина и баранина, домашнее тесто, лук, сорпа', kk: 'Жылқы мен қой еті, үй қамыры, пияз, сорпа' },
      price: 3900,
      weight: '450 г',
      badges: ['hit'],
    }),
    dish({
      id: 'plov',
      categoryId: 'national',
      name: { ru: 'Плов', kk: 'Палау' },
      description: { ru: 'Рис, баранина, морковь, нут, специи', kk: 'Күріш, қой еті, сәбіз, ноқат, дәмдеуіштер' },
      price: 2400,
      weight: '350 г',
    }),
    dish({
      id: 'manty',
      categoryId: 'national',
      name: { ru: 'Манты', kk: 'Мәнті' },
      description: { ru: 'Говядина и тыква, 5 штук, сметана', kk: 'Сиыр еті мен асқабақ, 5 дана, қаймақ' },
      price: 2200,
      weight: '5 шт.',
      variants: [
        { id: 'beef', name: { ru: 'С говядиной', kk: 'Сиыр етімен' }, price: 2200 },
        { id: 'pumpkin', name: { ru: 'С тыквой', kk: 'Асқабақпен' }, price: 1900 },
      ],
    }),
    dish({
      id: 'lagman',
      categoryId: 'national',
      name: { ru: 'Лагман жареный', kk: 'Қуырылған лағман' },
      description: { ru: 'Тянутая лапша, говядина, овощи', kk: 'Созылған кеспе, сиыр еті, көкөністер' },
      price: 2300,
      weight: '400 г',
      badges: ['spicy'],
    }),
    dish({
      id: 'caesar',
      categoryId: 'salads',
      name: { ru: 'Цезарь с курицей', kk: 'Тауық етімен Цезарь' },
      description: { ru: 'Романо, курица, пармезан, сухарики, соус цезарь', kk: 'Романо, тауық еті, пармезан, кептірілген нан, цезарь тұздығы' },
      price: 2600,
      weight: '250 г',
    }),
    dish({
      id: 'greek',
      categoryId: 'salads',
      name: { ru: 'Греческий', kk: 'Грек салаты' },
      description: { ru: 'Огурцы, томаты, перец, оливки, фета', kk: 'Қияр, қызанақ, бұрыш, зәйтүн, фета' },
      price: 2200,
      weight: '250 г',
      badges: ['new'],
    }),
    dish({
      id: 'cola',
      categoryId: 'drinks',
      name: { ru: 'Кока-кола', kk: 'Кока-кола' },
      price: 600,
      weight: '0,5 л',
    }),
    dish({
      id: 'ayran',
      categoryId: 'drinks',
      name: { ru: 'Айран', kk: 'Айран' },
      price: 500,
      weight: '0,5 л',
    }),
    dish({
      id: 'tea',
      categoryId: 'drinks',
      name: { ru: 'Чай чёрный', kk: 'Қара шай' },
      description: { ru: 'Чайник на двоих', kk: 'Екі адамға арналған шәугім' },
      price: 900,
      weight: '0,8 л',
      variants: [
        { id: 'plain', name: { ru: 'Без молока', kk: 'Сүтсіз' }, price: 900 },
        { id: 'milk', name: { ru: 'С молоком', kk: 'Сүтпен' }, price: 1000 },
      ],
    }),
    dish({
      id: 'chak-chak',
      categoryId: 'desserts',
      name: { ru: 'Чак-чак', kk: 'Шақ-шақ' },
      description: { ru: 'Медовый, с орехами', kk: 'Балды, жаңғақпен' },
      price: 1200,
      weight: '200 г',
    }),
    dish({
      id: 'cheesecake',
      categoryId: 'desserts',
      name: { ru: 'Чизкейк ягодный', kk: 'Жидекті чизкейк' },
      price: 1500,
      weight: '150 г',
      badges: ['new'],
    }),
  ],
  zones: [
    { id: 'center', name: { ru: 'Центр', kk: 'Орталық' }, price: 600, minOrder: 3000, freeFrom: 10000, active: true },
    { id: 'city', name: { ru: 'Остальной город', kk: 'Қаланың басқа бөлігі' }, price: 1000, minOrder: 4000, freeFrom: 15000, active: true },
    { id: 'suburbs', name: { ru: 'Пригород', kk: 'Қала маңы' }, price: 2000, minOrder: 6000, freeFrom: 0, active: true },
  ],
  services: [
    { id: 'cutlery', name: { ru: 'Приборы и салфетки', kk: 'Құрал-жабдық пен майлық' }, price: 0, active: true },
    { id: 'gift', name: { ru: 'Подарочная упаковка', kk: 'Сыйлық орамасы' }, description: { ru: 'Коробка с лентой и открыткой', kk: 'Лентасы мен ашықхаты бар қорап' }, price: 700, active: true },
  ],
  delivery: { enabled: true, pickup: true, pickupAddress: 'Алматы, пр. Абая, 10', deliveryMinutes: 60, pickupMinutes: 30 },
  hours: { open: '10:00', close: '23:00', days: [true, true, true, true, true, true, true] },
  payments: { cash: true, card: true, kaspi: true, kaspiPhone: '77001234567', kaspiName: 'ИП Дастархан' },
};

export const demoCompany: Company = {
  name: 'Дастархан',
  tagline: { ru: 'Горячая еда с доставкой по городу', kk: 'Қала бойынша ыстық тағам жеткізу' },
  phone: '77001234567',
  whatsapp: '77001234567',
  accent: '#C2183F',
  logoVersion: null,
  instagram: '',
};
