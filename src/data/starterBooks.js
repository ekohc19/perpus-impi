// Koleksi buku awal (siap dibaca langsung secara offline & hangat) + katalog kurasi pembuka.
// Seluruh karya sastra yang disertakan merupakan naskah domain publik atau panduan asli Perpus Impi.

export const STARTER_BOOKS = [
  {
    id: 'starter-panduan-impi',
    title: 'Selamat Datang di Perpus Impi',
    author: 'Catatan Ruang Baca Pribadi',
    language: 'id',
    format: 'book',
    sourceType: 'builtin',
    sourceLabel: 'Panduan Ruang Baca',
    shelf: 'reading',
    coverUrl: './public/covers/panduan-impi.jpg',
    description: 'Panduan singkat menikmati ruang baca pribadi tanpa login: unggah EPUB/PDF, sorot kalimat, baca katalog gratis, hingga satukan semua akun buku berbayar.',
    progress: { chapterIndex: 0, scrollRatio: 0, percent: 15 },
    addedAt: '2026-12-31T08:00:00Z',
    lastReadAt: '2026-12-31T09:30:00Z',
    chapters: [
      {
        id: 'bab-1',
        title: '1. Ruang Baca yang Tenang',
        html: `
          <h2>1. Ruang Baca yang Tenang</h2>
          <p>Selamat datang di <strong>Perpus Impi</strong>—sudut tenang pribadi untuk menikmati bacaan tanpa perlu masuk akun, tanpa distraksi media sosial, dan tanpa cahaya layar yang melelahkan mata.</p>
          <p>Semua buku yang kamu unggah, halaman terakhir yang kamu buka, warna tema favorit, hingga kutipan yang kamu sorot tersimpan aman langsung di perangkat ini.</p>
          <blockquote>"Ruang baca yang baik bukan tentang seberapa cepat kita menamatkan halaman, melainkan seberapa tenang kita bisa berlama-lama di dalamnya."</blockquote>
          <p>Cobalah menekan tombol <strong>Tampilan (Aa)</strong> di pojok kanan atas halaman ini. Kamu bisa berpindah kapan saja antara tiga palet hangat:</p>
          <ul>
            <li><strong>Kertas Hangat</strong> — bernuansa kertas novel alami untuk membaca di siang hari.</li>
            <li><strong>Sepia Senja</strong> — hangat keemasan untuk sore hari dan mengurangi paparan cahaya biru.</li>
            <li><strong>Malam Teduh</strong> — arang gelap lembut dengan teks krem agar nyaman dibaca sebelum tidur.</li>
          </ul>
        `,
      },
      {
        id: 'bab-2',
        title: '2. Membaca File Pribadi & Katalog Gratis',
        html: `
          <h2>2. Membaca File Pribadi &amp; Katalog Gratis</h2>
          <p>Perpus Impi dibangun dengan pendekatan <strong>hybrid</strong>. Kamu bisa mengisi rak pribadimu dari berbagai sumber sekaligus:</p>
          <ol>
            <li><strong>Unggah File Sendiri:</strong> Seret dan lepas file <code>.epub</code>, <code>.pdf</code>, <code>.txt</code>, atau <code>.md</code> ke halaman Rak Buku. File EPUB akan otomatis dibaca per bab lengkap dengan daftar isi, sementara file PDF dilengkapi filter kertas hangat agar tetap nyaman di mata.</li>
            <li><strong>Wikisource Indonesia:</strong> Buka menu <em>Jelajah</em> untuk mencari dan membaca karya sastra serta naskah sejarah Nusantara secara langsung di dalam Perpus Impi.</li>
            <li><strong>Project Gutenberg &amp; Open Library:</strong> Jelajahi puluhan ribu buku klasik dunia gratis, simpan ke rak, atau unduh format EPUB-nya untuk dibaca offline.</li>
          </ol>
          <p>Saat menemukan kalimat yang menyentuh di halaman baca, cukup <strong>blok (seleksi) teks tersebut</strong>—menu sorot hangat akan muncul otomatis agar kamu bisa menyimpannya bersama catatan pribadimu.</p>
        `,
      },
      {
        id: 'bab-3',
        title: '3. Menyatukan Semua Layanan Berbayarmu',
        html: `
          <h2>3. Menyatukan Semua Layanan Berbayarmu</h2>
          <p>Jika kamu memiliki akun di <strong>Gramedia Digital, Google Play Books, Amazon Kindle, Rakuten Kobo, iPusnas,</strong> dan <strong>Everand</strong>, menu <strong>Hub Layanan</strong> membantu menyatukan semuanya dari satu pintu.</p>
          <p>Karena buku komersial dilindungi DRM di aplikasi resmi masing-masing, Perpus Impi berperan sebagai pusat kendali bacaan pribadimu:</p>
          <ul>
            <li>Cari satu judul buku sekali ketik, lalu lompat langsung ke layanan yang kamu inginkan dalam satu klik.</li>
            <li>Tambahkan buku yang sedang kamu baca di Kindle, Gramedia Digital, atau iPusnas ke <strong>Rak Buku</strong> sebagai <em>Buku Eksternal</em> agar progres halaman dan semua kutipan favoritmu tetap terkumpul di <strong>Jurnal Catatan</strong>.</li>
            <li>Gunakan fitur <strong>Cadangkan (Export JSON)</strong> di Pengaturan kapan saja untuk menyimpan arsip rak dan catatanmu secara aman.</li>
          </ul>
          <p>Selamat membaca dengan pelan dan nikmati setiap lembarnya.</p>
        `,
      },
    ],
  },
  {
    id: 'starter-surat-kartini',
    title: 'Habis Gelap Terbitlah Terang (Surat Pilihan)',
    author: 'R.A. Kartini',
    language: 'id',
    format: 'book',
    sourceType: 'public-domain',
    sourceLabel: 'Domain Publik · Nusantara',
    shelf: 'reading',
    coverUrl: './public/covers/sastra-nusantara.jpg',
    description: 'Petikan surat-surat bersejarah Raden Adjeng Kartini (1899–1903) tentang kerinduan pada ilmu, buku, dan fajar kebebasan berpikir. Naskah domain publik.',
    progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
    addedAt: '2026-12-30T10:00:00Z',
    lastReadAt: '2026-12-30T18:00:00Z',
    chapters: [
      {
        id: 'surat-1',
        title: 'Surat kepada Nona Zeehandelaar (25 Mei 1899)',
        html: `
          <h2>Kepada Nona Stella Zeehandelaar</h2>
          <p><em>Jepara, 25 Mei 1899</em></p>
          <p>Saya sangat ingin berkenalan dengan seorang "gadis modern", yaitu gadis yang berani, yang dapat berdiri sendiri, yang menarik hati saya sepenuhnya; yang menempuh jalan hidupnya dengan langkah cepat, tegap, dan gembira; yang bekerja bukan hanya untuk keselamatan dan kebahagiaan dirinya sendiri, melainkan juga berjuang untuk masyarakat luas demi kebahagiaan sesama manusia.</p>
          <p>Betapa menyala-nyala semangat saya menyambut zaman baru! Ya, boleh saya katakan bahwa dalam pikiran dan perasaan, saya tidak lagi hidup di zaman Hindia yang lama, melainkan sepenuhnya hidup bersama saudara-saudara perempuan saya di negeri yang jauh nun di sana, yang terus maju ke depan.</p>
          <p>Seandainya hukum negeri saya mengizinkan, saya ingin sekali menyerahkan diri sepenuhnya pada cita-cita dan usaha perempuan modern di Eropa. Namun adat yang sudah berabad-abad umurnya, yang tidak mudah dipatahkan, masih mengikat kami erat-erat dalam pelukannya. Kelak, suatu hari, pelukan itu tentu akan terlepas juga—tetapi entah kapan, mungkin baru tiga atau empat turunan lagi.</p>
          <blockquote>"Ah, alangkah indahnya hidup di zaman ini: zaman peralihan dari yang lama menuju yang baru!"</blockquote>
          <p>Selama bertahun-tahun dalam pingitan, sahabat saya yang paling setia hanyalah buku-buku. Bersama buku dan surat kabar, jendela kamar yang sempit terbuka lebar ke seluruh penjuru dunia. Tidak ada tembok yang cukup tinggi untuk mengurung pikiran yang gemar membaca.</p>
        `,
      },
      {
        id: 'surat-2',
        title: 'Tentang Buku & Cahaya Pengetahuan (18 Agustus 1899)',
        html: `
          <h2>Tentang Buku dan Cahaya Pengetahuan</h2>
          <p><em>Jepara, 18 Agustus 1899</em></p>
          <p>Stella, tahukah engkau apa yang paling menenangkan hati saya di hari-hari sunyi? Membaca di beranda ketika angin laut Jepara berembus pelan membawa aroma senja, sambil membuka halaman demi halaman karangan yang berbicara jujur tentang kemanusiaan.</p>
          <p>Ayahanda memberi kami kebebasan membaca apa saja yang dapat memperluas budi pekerti dan akal pikiran. Di rumah ini, buku bukan sekadar hiasan lemari kayu, melainkan jembatan untuk memahami nasib bangsa kami sendiri dengan mata yang lebih terang.</p>
          <p>Terkadang saya berhenti membaca di tengah bab, memandang langit yang perlahan berubah jingga, lalu menulis catatan kecil di tepi kertas. Dari sanalah saya belajar bahwa membaca adalah separuh perjalanan; merenungkan dan menuliskannya kembali adalah separuh perjalanan lainnya.</p>
        `,
      },
      {
        id: 'surat-3',
        title: 'Habis Gelap Terbitlah Terang (Refleksi 1901)',
        html: `
          <h2>Habis Gelap Terbitlah Terang</h2>
          <p><em>Jepara, 1901</em></p>
          <p>Banyak sekali hal yang gelap di sekeliling kita, tetapi tidak pernah ada malam yang kekal. Sebagaimana fajar selalu datang menepati janjinya setelah malam yang panjang, demikian pula terang pengetahuan akan menemukan jalannya menembus dinding kebodohan.</p>
          <p>Kami tidak memohon kemewahan atau pujian; kami hanya menginginkan kesempatan untuk belajar, untuk berpikir dengan jernih, dan untuk meneruskan pelita itu kepada generasi yang datang sesudah kami.</p>
          <blockquote>"Door duisternis tot licht — habis gelap, terbitlah terang."</blockquote>
          <p><em>Catatan: Naskah lengkap surat-surat R.A. Kartini dan berbagai karya sastra klasik Indonesia lainnya juga dapat dicari langsung di tab Jelajah → Wikisource Indonesia.</em></p>
        `,
      },
    ],
  },
  {
    id: 'starter-gift-of-magi',
    title: 'The Gift of the Magi',
    author: 'O. Henry',
    language: 'en',
    format: 'book',
    sourceType: 'public-domain',
    sourceLabel: 'Domain Publik · Project Gutenberg',
    shelf: 'want',
    coverUrl: './public/covers/klasik-dunia.jpg',
    description: 'Cerita pendek klasik yang hangat dan tak lekang waktu tentang cinta, pengorbanan, sebuah jam saku emas, dan rambut panjang yang indah. Domain publik (1905).',
    progress: { chapterIndex: 0, scrollRatio: 0, percent: 0 },
    addedAt: '2026-12-29T14:00:00Z',
    lastReadAt: null,
    chapters: [
      {
        id: 'part-1',
        title: 'Part I · One Dollar and Eighty-Seven Cents',
        html: `
          <h2>Part I · One Dollar and Eighty-Seven Cents</h2>
          <p>One dollar and eighty-seven cents. That was all. And sixty cents of it was in pennies. Pennies saved one and two at a time by bulldozing the grocer and the vegetable man and the butcher until one's cheeks burned with the silent imputation of parsimony that such close dealing implied. Three times Della counted it. One dollar and eighty-seven cents. And the next day would be Christmas.</p>
          <p>There was clearly nothing to do but flop down on the shabby little couch and howl. So Della did it. Which instigates the moral reflection that life is made up of sobs, sniffles, and smiles, with sniffles predominating.</p>
          <p>Della finished her cry and attended to her cheeks with the powder rag. She stood by the window and looked out dully at a gray cat walking a gray fence in a gray backyard. Tomorrow would be Christmas Day, and she had only $1.87 with which to buy Jim a present. She had been saving every penny she could for months, with this result. Many a happy hour she had spent planning for something nice for him. Something fine and rare and sterling—something just a little bit near to being worthy of the honor of being owned by Jim.</p>
          <p>Now, there were two possessions of the James Dillingham Youngs in which they both took a mighty pride. One was Jim's gold watch that had been his father's and his grandfather's. The other was Della's hair. Had the Queen of Sheba lived in the flat across the airshaft, Della would have let her hair hang out the window some day to dry just to depreciate Her Majesty's jewels and gifts.</p>
        `,
      },
      {
        id: 'part-2',
        title: 'Part II · The Platinum Fob Chain',
        html: `
          <h2>Part II · The Platinum Fob Chain</h2>
          <p>So now Della's beautiful hair fell about her rippling and shining like a cascade of brown waters. It reached below her knee and made itself almost a garment for her. And then she did it up again nervously and quickly. Once she faltered for a minute and stood still while a tear or two splashed on the worn red carpet.</p>
          <p>On went her old brown jacket; on went her old brown hat. With a whirl of skirts and with the brilliant sparkle still in her eyes, she fluttered out the door and down the stairs to the street. Where she stopped the sign read: <em>"Mme. Sofronie. Hair Goods of All Kinds."</em></p>
          <p>"Will you buy my hair?" asked Della.</p>
          <p>"I buy hair," said Madame. "Take yer hat off and let's have a sight at the looks of it."</p>
          <p>"Twenty dollars," said Madame, lifting the mass with a practised hand.</p>
          <p>"Give it to me quick," said Della.</p>
          <p>Oh, and the next two hours tripped by on rosy wings. She was ransacking the stores for Jim's present. She found it at last. It surely had been made for Jim and no one else. It was a platinum fob chain simple and chaste in design, properly proclaiming its value by substance alone and not by meretricious ornamentation—as all good things should do. It was even worthy of The Watch. Twenty-one dollars they took from her for it, and she hurried home with the 87 cents.</p>
        `,
      },
      {
        id: 'part-3',
        title: 'Part III · The Wisest of All',
        html: `
          <h2>Part III · The Wisest of All</h2>
          <p>At seven o'clock the coffee was made and the frying-pan was on the back of the stove hot and ready to cook the chops. Jim was never late. Della doubled the fob chain in her hand and sat on the corner of the table near the door that he always entered. Then she heard his step on the stair away down on the first flight, and she turned white for just a moment.</p>
          <p>The door opened and Jim stepped in and closed it. His eyes were fixed upon Della, and there was an expression in them that she could not read, and it terrified her. It was not anger, nor surprise, nor disapproval, nor horror, nor any of the sentiments that she had been prepared for. He simply stared at her fixedly with that peculiar expression on his face.</p>
          <p>"Don't make any mistake, Dell," he said, drawing a package from his overcoat pocket and throwing it upon the table. "I don't think there's anything in the way of a haircut or a shave or a shampoo that could make me like my girl any less. But if you'll unwrap that package you may see why you had me going a while at first."</p>
          <p>White fingers and nimble tore at the string and paper. And then an ecstatic scream of joy; and then, alas! a quick feminine change to hysterical tears and wails. For there lay The Combs—the set of combs, side and back, that Della had worshipped long in a Broadway window. Beautiful combs, pure tortoise shell, with jewelled rims—just the shade to wear in the beautiful vanished hair.</p>
          <p>She held out her eager palm with the precious metal chain gleaming dull and bright. "Give me your watch. I want to see how it looks on it."</p>
          <p>Instead of obeying, Jim tumbled down on the couch and put his hands under the back of his head and smiled. "Dell," said he, "let's put our Christmas presents away and keep 'em a while. They're too nice to use just at present. I sold the watch to get the money to buy your combs. And now suppose you put the chops on."</p>
          <blockquote>"Of all who give and receive gifts, such as they are wisest. Everywhere they are wisest. They are the magi."</blockquote>
        `,
      },
    ],
  },
];

// Kurasi pembuka di tab Jelajah (tersedia seketika bahkan saat luring, plus bisa dicari langsung secara daring)
export const CURATED_DISCOVERY = [
  {
    id: 'curated-ws-sitti',
    title: 'Hikayat Hang Tuah (Wikisource)',
    author: 'Karya Sastra Klasik Melayu',
    language: 'id',
    source: 'wikisource-id',
    sourceLabel: 'Wikisource Indonesia',
    kind: 'free',
    wikiTitle: 'Hikayat Hang Tuah',
    readUrl: 'https://id.wikisource.org/wiki/Hikayat_Hang_Tuah',
    description: 'Epos sastra klasik Nusantara tentang kesetiaan dan pengembaraan laksamana legendaris.',
  },
  {
    id: 'curated-ws-kartini',
    title: 'Habis Gelap Terbitlah Terang',
    author: 'R.A. Kartini',
    language: 'id',
    source: 'wikisource-id',
    sourceLabel: 'Wikisource Indonesia',
    kind: 'free',
    wikiTitle: 'Habis Gelap Terbitlah Terang',
    readUrl: 'https://id.wikisource.org/wiki/Habis_Gelap_Terbitlah_Terang',
    description: 'Kumpulan surat pemikiran dan cita-cita R.A. Kartini di Wikisource Bahasa Indonesia.',
  },
  {
    id: 'curated-pg-1342',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    language: 'en',
    source: 'gutenberg',
    sourceLabel: 'Project Gutenberg',
    kind: 'free',
    gutenbergId: 1342,
    readUrl: 'https://www.gutenberg.org/ebooks/1342.html.images',
    epubUrl: 'https://www.gutenberg.org/ebooks/1342.epub3.images',
    textUrl: 'https://www.gutenberg.org/cache/epub/1342/pg1342.txt',
    description: 'Novel klasik romansa dan kritik sosial yang jenaka dan elegan karya Jane Austen.',
  },
  {
    id: 'curated-pg-1661',
    title: 'The Adventures of Sherlock Holmes',
    author: 'Arthur Conan Doyle',
    language: 'en',
    source: 'gutenberg',
    sourceLabel: 'Project Gutenberg',
    kind: 'free',
    gutenbergId: 1661,
    readUrl: 'https://www.gutenberg.org/ebooks/1661.html.images',
    epubUrl: 'https://www.gutenberg.org/ebooks/1661.epub3.images',
    textUrl: 'https://www.gutenberg.org/cache/epub/1661/pg1661.txt',
    description: 'Dua belas kisah misteri klasik detektif paling ikonik di Baker Street.',
  },
  {
    id: 'curated-pg-2680',
    title: 'Meditations',
    author: 'Marcus Aurelius',
    language: 'en',
    source: 'gutenberg',
    sourceLabel: 'Project Gutenberg',
    kind: 'free',
    gutenbergId: 2680,
    readUrl: 'https://www.gutenberg.org/ebooks/2680.html.images',
    epubUrl: 'https://www.gutenberg.org/ebooks/2680.epub3.images',
    textUrl: 'https://www.gutenberg.org/cache/epub/2680/pg2680.txt',
    description: 'Catatan pribadi filsafat Stoikisme tentang ketenangan batin dan kebijaksanaan hidup.',
  },
  {
    id: 'curated-paid-filosofi-teras',
    title: 'Filosofi Teras',
    author: 'Henry Manampiring',
    language: 'id',
    source: 'paid-hub',
    sourceLabel: 'Layanan Berbayar & Perpusnas',
    kind: 'paid',
    recommendedServices: ['gramedia', 'google-play', 'ipusnas', 'kobo'],
    description: 'Pengantar filsafat Stoa yang ringan dan relevan untuk menghadapi kecemasan modern.',
  },
  {
    id: 'curated-paid-bumi-manusia',
    title: 'Bumi Manusia',
    author: 'Pramoedya Ananta Toer',
    language: 'id',
    source: 'paid-hub',
    sourceLabel: 'Layanan Berbayar & Perpusnas',
    kind: 'paid',
    recommendedServices: ['gramedia', 'google-play', 'kindle', 'ipusnas'],
    description: 'Bagian pertama Tetralogi Buru—roman sejarah agung Indonesia di awal abad ke-20.',
  },
  {
    id: 'curated-paid-atomic-habits',
    title: 'Atomic Habits',
    author: 'James Clear',
    language: 'id',
    source: 'paid-hub',
    sourceLabel: 'Layanan Berbayar · Global',
    kind: 'paid',
    recommendedServices: ['gramedia', 'google-play', 'kindle', 'kobo', 'everand', 'bacaapps'],
    description: 'Perubahan kecil yang memberikan hasil luar biasa melalui sistem kebiasaan sehari-hari.',
  },
];

// Pilihan buku ringkasan & audio populer dari BacaApps (bacaapps.id) untuk tab Jelajah
export const BACAAPPS_CATALOG = [
  {
    id: 'bacaapps-madilog',
    title: 'Madilog',
    author: 'Tan Malaka',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 32 mnt',
    kind: 'free',
    topic: 'Filsafat & Spiritualitas',
    readUrl: 'https://www.bacaapps.id/book/madilog',
    description: 'Ringkasan 16 poin penting tentang Materialisme, Dialektika, dan Logika untuk berpikir rasional dan ilmiah.',
  },
  {
    id: 'bacaapps-filosofi-teras',
    title: 'Filosofi Teras',
    author: 'Henry Manampiring',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 32 mnt',
    kind: 'free',
    topic: 'Filsafat & Spiritualitas',
    readUrl: 'https://www.bacaapps.id/book/filosofi-teras',
    description: 'Ringkasan 16 poin Stoisisme praktis: dikotomi kendali dan cara tenang menghadapi kecemasan modern.',
  },
  {
    id: 'bacaapps-laut-bercerita',
    title: 'Laut Bercerita',
    author: 'Leila S. Chudori',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 30 mnt',
    kind: 'free',
    topic: 'Seni & Hiburan',
    readUrl: 'https://www.bacaapps.id/book/laut-bercerita',
    description: 'Ringkasan 15 poin penting kisah persahabatan, keberanian bersuara, dan ingatan keluarga aktivis 1998.',
  },
  {
    id: 'bacaapps-atomic-habits',
    title: 'Atomic Habits',
    author: 'James Clear',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 42 mnt',
    kind: 'free',
    topic: 'Personal Growth',
    readUrl: 'https://www.bacaapps.id/koleksi/buku-membangun-kebiasaan-baik',
    description: 'Ringkasan 21 poin membangun kebiasaan baik dan menyingkirkan kebiasaan buruk lewat perubahan kecil.',
  },
  {
    id: 'bacaapps-psychology-of-money',
    title: 'The Psychology of Money',
    author: 'Morgan Housel',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 32 mnt',
    kind: 'free',
    topic: 'Keuangan & Investasi',
    readUrl: 'https://www.bacaapps.id/popular-books',
    description: 'Pelajaran abadi tentang kekayaan, ketamakan, dan perilaku manusia dalam mengelola keuangan pribadi.',
  },
  {
    id: 'bacaapps-ikigai',
    title: 'Ikigai',
    author: 'Héctor García & Francesc Miralles',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 32 mnt',
    kind: 'free',
    topic: 'Filsafat & Spiritualitas',
    readUrl: 'https://www.bacaapps.id/book/ikigai',
    description: 'Ringkasan 16 poin rahasia hidup panjang, seimbang, dan bermakna ala penduduk Okinawa, Jepang.',
  },
  {
    id: 'bacaapps-mindset',
    title: 'Mindset',
    author: 'Carol Dweck',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 30 mnt',
    kind: 'free',
    topic: 'Personal Growth',
    readUrl: 'https://www.bacaapps.id/cat/personal-growth-1',
    description: 'Perbedaan pola pikir tetap (fixed mindset) dan pola pikir bertumbuh (growth mindset) dalam belajar dan berkarya.',
  },
  {
    id: 'bacaapps-courage-disliked',
    title: 'Berani Tidak Disukai (The Courage to Be Disliked)',
    author: 'Ichiro Kishimi & Fumitake Koga',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · Ringkasan',
    kind: 'free',
    topic: 'Psikologi & Hubungan',
    readUrl: 'https://www.bacaapps.id/book/the-courage-to-be-disliked',
    description: 'Dialog psikologi Adlerian tentang kebebasan memilih, memisahkan tugas hidup, dan keberanian menjadi diri sendiri.',
  },
  {
    id: 'bacaapps-eat-that-frog',
    title: 'Eat That Frog',
    author: 'Brian Tracy',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 28 mnt',
    kind: 'free',
    topic: 'Personal Growth',
    readUrl: 'https://www.bacaapps.id/book/eat-that-frog',
    description: 'Ringkasan 14 poin strategi mengalahkan kebiasaan menunda dengan menyelesaikan tugas paling penting lebih dulu.',
  },
  {
    id: 'bacaapps-cashflow-quadrant',
    title: 'Cashflow Quadrant',
    author: 'Robert T. Kiyosaki',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · 42 mnt',
    kind: 'free',
    topic: 'Keuangan & Investasi',
    readUrl: 'https://www.bacaapps.id/book/cashflow-quadrant',
    description: 'Ringkasan 21 poin tentang empat kuadran finansial (E, S, B, I) dan membangun arus kas investasi.',
  },
  {
    id: 'bacaapps-48-laws',
    title: 'The 48 Laws of Power',
    author: 'Robert Greene',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · Ringkasan',
    kind: 'free',
    topic: 'Personal Growth',
    readUrl: 'https://www.bacaapps.id/book/the-48-laws-of-power',
    description: 'Pelajaran strategi sosial, dinamika kekuasaan, dan kewaspadaan dalam dunia kerja maupun kepemimpinan.',
  },
  {
    id: 'bacaapps-deep-work',
    title: 'Deep Work',
    author: 'Cal Newport',
    language: 'id',
    source: 'bacaapps',
    sourceLabel: 'BacaApps · Ringkasan',
    kind: 'free',
    topic: 'Personal Growth',
    readUrl: 'https://www.bacaapps.id/cat/personal-growth-1',
    description: 'Aturan kerja mendalam tanpa distraksi untuk menghasilkan karya bernilai tinggi di era serba ramai.',
  },
];
