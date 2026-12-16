import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import ScreenHeader from "../components/ScreenHeader";
import { useLanguage } from "../context/LanguageContext";
import { useTheme } from "../context/ThemeContext";
import { LanguageCode } from "../i18n/translations";

type GuideRole = "visitor" | "buyer" | "artist";
type GuideStep = { title: string; body: string };
type GuideSection = {
  label: string;
  title: string;
  intro: string;
  steps: GuideStep[];
};

const GUIDE_COPY: Record<LanguageCode, {
  pageTitle: string;
  heroTitle: string;
  subtitle: string;
  roles: Record<GuideRole, string>;
  sections: Record<GuideRole, GuideSection>;
  noteTitle: string;
  noteBody: string;
  action: string;
  artistAction: string;
  support: string;
}> = {
  en: {
    pageTitle: "How FNAAD works",
    heroTitle: "FNAAD, step by step",
    subtitle: "A practical guide to discovering art, working with artists, and setting up your shop.",
    roles: { visitor: "Visitor", buyer: "Client / Buyer", artist: "Artist" },
    sections: {
      visitor: {
        label: "Browse without an account",
        title: "Explore FNAAD as a visitor",
        intro: "You can discover artwork and artists before deciding to create an account.",
        steps: [
          { title: "Discover the gallery", body: "Start on Home to see published artworks, featured artists, artist stories, and highlighted collections." },
          { title: "Find something specific", body: "Search by artwork or artist. Open Filters to narrow the gallery by category, region, mood, or sorting option." },
          { title: "Learn about an artwork", body: "Open an artwork to view its photos, description, listed price or price-on-request status, reviews, artist profile, and FNAAD Originality Passport. A passport may say artist-declared or FNAAD-verified; check the exact label and evidence shown." },
          { title: "Know when to join", body: "Browsing is public. Sign in when you want to save favorites, like or comment, follow artists, send an inquiry, request custom work, or message an artist." },
        ],
      },
      buyer: {
        label: "Discover, enquire, and commission",
        title: "Use FNAAD as a client",
        intro: "A customer account lets you save artwork and contact artists. Choose the customer role when you create an account.",
        steps: [
          { title: "Choose an artwork", body: "Compare the photos and description, check whether the artist lists a price or says price on request, and read the artist profile and available reviews. Use the heart to save work for later." },
          { title: "Start a conversation", body: "For a listed-price artwork, use the purchase inquiry button. If the price is not listed, choose the price discussion option. You can continue in FNAAD messages; WhatsApp contact is also available on listings that provide it." },
          { title: "Agree on the details before paying", body: "FNAAD connects you with the artist; the artwork page does not take payment through an in-app checkout. Confirm the final price, payment method, delivery or pickup, and timing directly with the artist before sending money. Artist subscriptions are a separate in-app payment." },
          { title: "Follow progress and review", body: "Keep the conversation for the order timeline: discussing, confirmed, then delivered. The customer confirms the order and the artist marks it delivered. When eligible after delivery, you can leave a rating and review from the conversation." },
          { title: "Request something made for you", body: "Use Artwork Requests to describe your idea, category, budget, region, and an optional reference image. Artists can respond; review replies and manage your requests from My Artwork Requests." },
        ],
      },
      artist: {
        label: "Showcase and manage your art",
        title: "Use FNAAD as an artist",
        intro: "Create an artist account to present your work, receive inquiries, and connect with potential clients.",
        steps: [
          { title: "Create an artist account", body: "Choose Join and select the artist role during registration. Sign in afterward to open the Artist space." },
          { title: "Build a recognizable profile", body: "Add your brand or artist name, artistic practice, biography, profile image, and any portfolio or social links you want clients to see." },
          { title: "Check your subscription", body: "The Artist space shows your subscription status and current plans. Select a plan and complete its payment steps there; the available price and duration are shown in the app and may change." },
          { title: "Publish an artwork", body: "Choose Add Artwork, then enter a title, description, category, creation method, mood, and price if you have one. Add at least one photo. Leave price empty for price on request; optional creation evidence can support your originality information. New listings may be pending review before they appear publicly." },
          { title: "Manage your gallery and clients", body: "Use My Artworks to review listings, create Status updates to showcase work, answer customer messages and calls, respond to artwork requests, and check your analytics. Keep prices, availability, delivery terms, and communication clear." },
        ],
      },
    },
    noteTitle: "A note about payments",
    noteBody: "FNAAD provides the gallery and communication tools. Buyers and artists arrange payment and delivery for artwork directly with each other; check all terms with the artist first. Subscription payments for artists are handled separately in the Artist space.",
    action: "Explore artworks",
    artistAction: "Create an artist account",
    support: "Contact support",
  },
  fr: {
    pageTitle: "Comment utiliser FNAAD",
    heroTitle: "FNAAD, étape par étape",
    subtitle: "Un guide pratique pour découvrir des œuvres, échanger avec les artistes et créer votre boutique.",
    roles: { visitor: "Visiteur", buyer: "Client / Acheteur", artist: "Artiste" },
    sections: {
      visitor: {
        label: "Parcourir sans compte",
        title: "Découvrir FNAAD en tant que visiteur",
        intro: "Vous pouvez découvrir les œuvres et les artistes avant de créer un compte.",
        steps: [
          { title: "Découvrir la galerie", body: "La page Accueil présente les œuvres publiées, les artistes à la une, leurs actualités et les collections mises en avant." },
          { title: "Trouver une œuvre", body: "Recherchez une œuvre ou un artiste. Ouvrez les filtres pour choisir une catégorie, une région, une ambiance ou un ordre de tri." },
          { title: "En savoir plus", body: "Une fiche présente les photos, la description, le prix ou la mention prix sur demande, les avis disponibles, le profil de l’artiste et le Passeport d’originalité FNAAD. Vérifiez s’il est déclaré par l’artiste ou vérifié par FNAAD, ainsi que les preuves indiquées." },
          { title: "Créer un compte si nécessaire", body: "La navigation est publique. Connectez-vous pour enregistrer des favoris, aimer ou commenter, suivre des artistes, envoyer une demande, commander une création ou leur écrire." },
        ],
      },
      buyer: {
        label: "Découvrir, contacter et commander",
        title: "Utiliser FNAAD comme client",
        intro: "Un compte client permet d’enregistrer des œuvres et de contacter les artistes. Choisissez le rôle client lors de l’inscription.",
        steps: [
          { title: "Choisir une œuvre", body: "Consultez les photos et la description, vérifiez si un prix est affiché ou si le prix est sur demande, puis lisez le profil de l’artiste et les avis disponibles. Utilisez le cœur pour garder une œuvre en favori." },
          { title: "Contacter l’artiste", body: "Pour une œuvre avec un prix, utilisez le bouton de demande d’achat. Si le prix n’est pas indiqué, choisissez la discussion du prix. Continuez dans les messages FNAAD ; WhatsApp est aussi proposé sur les fiches qui affichent ce contact." },
          { title: "Confirmer les conditions avant de payer", body: "FNAAD vous met en relation avec l’artiste ; la fiche d’œuvre ne propose pas de paiement intégré pour l’achat. Confirmez directement avec l’artiste le prix final, le mode de paiement, la livraison ou le retrait et le délai avant tout paiement. L’abonnement artiste est un paiement distinct dans l’application." },
          { title: "Suivre la commande et laisser un avis", body: "Gardez la conversation pour suivre les étapes : discussion, confirmation, puis livraison. Le client confirme la commande et l’artiste la marque comme livrée. Après livraison, un avis peut être laissé depuis la conversation si votre commande est éligible." },
          { title: "Demander une création personnalisée", body: "Dans Demandes d’œuvres, décrivez votre idée, la catégorie, le budget, la région et ajoutez éventuellement une image de référence. Consultez les réponses et gérez vos demandes dans Mes demandes d’œuvres." },
        ],
      },
      artist: {
        label: "Présenter et gérer vos œuvres",
        title: "Utiliser FNAAD comme artiste",
        intro: "Créez un compte artiste pour présenter vos créations, recevoir des demandes et échanger avec des clients.",
        steps: [
          { title: "Créer un compte artiste", body: "Choisissez Rejoindre, puis le rôle artiste lors de l’inscription. Connectez-vous ensuite et ouvrez l’espace Artiste." },
          { title: "Soigner votre profil", body: "Ajoutez votre nom d’artiste ou de marque, votre pratique artistique, une biographie, une photo de profil et les liens de portfolio ou de réseaux sociaux que vous souhaitez partager." },
          { title: "Consulter l’abonnement", body: "L’espace Artiste affiche l’état de l’abonnement et les offres disponibles. Choisissez une durée et suivez les étapes de paiement ; le prix et la durée actuels sont indiqués dans l’application et peuvent évoluer." },
          { title: "Publier une œuvre", body: "Choisissez Ajouter une œuvre, puis indiquez le titre, la description, la catégorie, la méthode de création, l’ambiance et le prix si vous en avez un. Ajoutez au moins une photo. Laissez le prix vide pour afficher prix sur demande ; des preuves de création peuvent être ajoutées en option. Une nouvelle œuvre peut être en attente de vérification avant sa publication." },
          { title: "Gérer votre galerie et vos clients", body: "Dans Mes œuvres, suivez vos annonces ; publiez des actualités pour les présenter, répondez aux messages et appels, répondez aux demandes d’œuvres et consultez vos statistiques. Précisez les prix, la disponibilité, les modalités de livraison et les délais." },
        ],
      },
    },
    noteTitle: "À propos des paiements",
    noteBody: "FNAAD fournit la galerie et les outils de communication. Pour l’achat d’une œuvre, le client et l’artiste conviennent directement du paiement et de la livraison ; vérifiez toutes les conditions avec l’artiste avant de payer. L’abonnement artiste est géré séparément dans l’espace Artiste.",
    action: "Découvrir les œuvres",
    artistAction: "Créer un compte artiste",
    support: "Contacter l’assistance",
  },
  es: {
    pageTitle: "Cómo usar FNAAD",
    heroTitle: "FNAAD, paso a paso",
    subtitle: "Una guía práctica para descubrir obras, contactar con artistas y crear tu tienda.",
    roles: { visitor: "Visitante", buyer: "Cliente / Comprador", artist: "Artista" },
    sections: {
      visitor: {
        label: "Explora sin cuenta",
        title: "Descubre FNAAD como visitante",
        intro: "Puedes explorar obras y artistas antes de decidir si quieres crear una cuenta.",
        steps: [
          { title: "Descubre la galería", body: "En Inicio encontrarás obras publicadas, artistas destacados, historias de artistas y colecciones seleccionadas." },
          { title: "Busca algo concreto", body: "Busca por obra o artista. Abre los filtros para elegir categoría, región, estilo o una opción de orden." },
          { title: "Conoce la obra", body: "Abre una obra para ver fotos, descripción, precio o precio a consultar, reseñas disponibles, perfil del artista y el Pasaporte de Originalidad FNAAD. Comprueba si figura como declarado por el artista o verificado por FNAAD, y revisa las pruebas indicadas." },
          { title: "Crea una cuenta cuando la necesites", body: "La navegación es pública. Inicia sesión para guardar favoritos, indicar que te gusta o comentar, seguir artistas, enviar una consulta, pedir una obra personalizada o escribir al artista." },
        ],
      },
      buyer: {
        label: "Descubre, consulta y encarga",
        title: "Usa FNAAD como cliente",
        intro: "Una cuenta de cliente te permite guardar obras y contactar con artistas. Elige el rol de cliente al registrarte.",
        steps: [
          { title: "Elige una obra", body: "Compara las fotos y la descripción, comprueba si hay un precio o si se consulta, y revisa el perfil y las reseñas disponibles. Pulsa el corazón para guardar la obra." },
          { title: "Inicia una conversación", body: "Si la obra tiene precio, usa el botón de consulta de compra. Si no tiene precio, elige la opción para hablar del precio. Puedes continuar por los mensajes de FNAAD; WhatsApp también aparece en los anuncios que ofrecen ese contacto." },
          { title: "Confirma las condiciones antes de pagar", body: "FNAAD te conecta con el artista; la ficha de la obra no cobra mediante un proceso de pago integrado. Confirma directamente el precio final, método de pago, entrega o recogida y plazo antes de enviar dinero. La suscripción de artista es un pago independiente dentro de la aplicación." },
          { title: "Sigue el pedido y deja una reseña", body: "Conserva la conversación para seguir las etapas: en conversación, confirmado y entregado. El cliente confirma el pedido y el artista lo marca como entregado. Si cumples los requisitos, después de la entrega puedes dejar una valoración desde la conversación." },
          { title: "Pide una obra personalizada", body: "En Solicitudes de obras, describe tu idea e indica categoría, presupuesto, región y, si quieres, una imagen de referencia. Consulta las respuestas y administra tus solicitudes en Mis solicitudes de obras." },
        ],
      },
      artist: {
        label: "Presenta y gestiona tu arte",
        title: "Usa FNAAD como artista",
        intro: "Crea una cuenta de artista para presentar tu obra, recibir consultas y conectar con clientes.",
        steps: [
          { title: "Crea una cuenta de artista", body: "Pulsa Unirse y elige el rol de artista durante el registro. Después inicia sesión y abre el espacio de Artista." },
          { title: "Completa tu perfil", body: "Añade tu nombre artístico o de marca, práctica artística, biografía, foto de perfil y los enlaces a tu portafolio o redes sociales que quieras compartir." },
          { title: "Revisa tu suscripción", body: "El espacio de Artista muestra el estado de la suscripción y los planes disponibles. Elige una duración y sigue los pasos de pago; el precio y la duración actuales aparecen en la aplicación y pueden cambiar." },
          { title: "Publica una obra", body: "Pulsa Añadir obra e introduce título, descripción, categoría, método de creación, estilo y precio si lo tienes. Añade al menos una foto. Deja el precio vacío para mostrar precio a consultar; puedes añadir pruebas de creación opcionales. Una nueva obra puede quedar pendiente de revisión antes de publicarse." },
          { title: "Gestiona tu galería y tus clientes", body: "Usa Mis obras para revisar anuncios, publica estados para mostrar tu trabajo, responde a mensajes y llamadas, contesta solicitudes de obras y consulta estadísticas. Comunica claramente precios, disponibilidad, entrega y plazos." },
        ],
      },
    },
    noteTitle: "Información sobre pagos",
    noteBody: "FNAAD ofrece la galería y las herramientas de comunicación. Para comprar una obra, cliente y artista acuerdan directamente el pago y la entrega; confirma todas las condiciones con el artista antes de pagar. La suscripción de artista se gestiona por separado en el espacio de Artista.",
    action: "Explorar obras",
    artistAction: "Crear una cuenta de artista",
    support: "Contactar con soporte",
  },
  ar: {
    pageTitle: "كيفية استخدام FNAAD",
    heroTitle: "FNAAD خطوة بخطوة",
    subtitle: "دليل عملي لاكتشاف الأعمال الفنية والتواصل مع الفنانين وإعداد متجرك.",
    roles: { visitor: "زائر", buyer: "عميل / مشتري", artist: "فنان" },
    sections: {
      visitor: {
        label: "تصفح بدون حساب",
        title: "اكتشف FNAAD كزائر",
        intro: "يمكنك استكشاف الأعمال والفنانين قبل إنشاء حساب.",
        steps: [
          { title: "اكتشف المعرض", body: "تعرّف على الأعمال المنشورة والفنانين المميزين وقصص الفنانين والمجموعات المختارة من الصفحة الرئيسية." },
          { title: "ابحث عما تريده", body: "ابحث باسم العمل أو الفنان. استخدم عوامل التصفية لاختيار الفئة أو المنطقة أو المزاج أو ترتيب النتائج." },
          { title: "تعرّف على العمل الفني", body: "افتح العمل لمشاهدة الصور والوصف والسعر أو عبارة السعر عند الطلب والتقييمات المتاحة وملف الفنان وجواز أصالة FNAAD. تحقق مما إذا كان الجواز مُعلنًا من الفنان أو موثقًا من FNAAD، وراجع الأدلة المعروضة." },
          { title: "أنشئ حسابًا عند الحاجة", body: "التصفح متاح للجميع. سجّل الدخول لحفظ الأعمال أو الإعجاب أو التعليق أو متابعة الفنانين أو إرسال استفسار أو طلب عمل مخصص أو مراسلة الفنان." },
        ],
      },
      buyer: {
        label: "اكتشف واستفسر واطلب",
        title: "استخدم FNAAD كعميل",
        intro: "يتيح لك حساب العميل حفظ الأعمال والتواصل مع الفنانين. اختر دور العميل عند إنشاء الحساب.",
        steps: [
          { title: "اختر عملًا فنيًا", body: "راجع الصور والوصف، وتحقق مما إذا كان السعر محددًا أو عند الطلب، واقرأ ملف الفنان والتقييمات المتاحة. استخدم رمز القلب لحفظ العمل." },
          { title: "ابدأ محادثة", body: "للعمل ذي السعر المحدد، أرسل استفسار شراء. إذا لم يكن السعر محددًا، اختر مناقشة السعر. تابع عبر رسائل FNAAD؛ وقد يتوفر واتساب في الأعمال التي تعرض هذا الخيار." },
          { title: "اتفق على التفاصيل قبل الدفع", body: "تربطك FNAAD بالفنان، لكن صفحة العمل لا تستقبل ثمن العمل عبر دفع مدمج داخل التطبيق. اتفق مباشرة مع الفنان على السعر النهائي وطريقة الدفع والتوصيل أو الاستلام والموعد قبل إرسال المال. اشتراك الفنان دفعة منفصلة داخل التطبيق." },
          { title: "تابع التقدم واكتب تقييمًا", body: "احتفظ بالمحادثة لمتابعة المراحل: قيد المناقشة، ثم مؤكّد، ثم تم التسليم. يؤكد العميل الطلب ويحدّث الفنان حالته إلى تم التسليم. إذا كنت مؤهلًا، يمكنك إضافة تقييم من المحادثة بعد التسليم." },
          { title: "اطلب عملًا مخصصًا", body: "في طلبات الأعمال، اشرح فكرتك وحدد الفئة والميزانية والمنطقة، وأرفق صورة مرجعية اختياريًا. راجع ردود الفنانين وأدر طلباتك من طلباتي الفنية." },
        ],
      },
      artist: {
        label: "اعرض أعمالك وأدرها",
        title: "استخدم FNAAD كفنان",
        intro: "أنشئ حساب فنان لعرض أعمالك واستقبال الاستفسارات والتواصل مع العملاء.",
        steps: [
          { title: "أنشئ حساب فنان", body: "اختر الانضمام ثم دور الفنان أثناء التسجيل. بعد ذلك سجّل الدخول وافتح مساحة الفنان." },
          { title: "أكمل ملفك الشخصي", body: "أضف اسمك الفني أو اسم العلامة وممارستك الفنية ونبذة عنك وصورة الملف وروابط معرض أعمالك أو شبكاتك الاجتماعية التي ترغب في مشاركتها." },
          { title: "راجع الاشتراك", body: "تعرض مساحة الفنان حالة اشتراكك والخطط الحالية. اختر المدة واتبع خطوات الدفع؛ السعر والمدة المعروضان في التطبيق هما الأحدث وقد يتغيران." },
          { title: "انشر عملًا فنيًا", body: "اختر إضافة عمل، ثم أدخل العنوان والوصف والفئة وطريقة الإنشاء والمزاج والسعر إن توفر. أضف صورة واحدة على الأقل. اترك السعر فارغًا لعرض عبارة السعر عند الطلب؛ ويمكنك إرفاق أدلة الإنشاء اختياريًا. قد يبقى العمل قيد المراجعة قبل ظهوره للعامة." },
          { title: "أدر معرضك وعملاءك", body: "استخدم أعمالي لمراجعة القوائم، وانشر تحديثات الحالة لعرض أعمالك، وأجب عن الرسائل والمكالمات وطلبات الأعمال، وراجع الإحصاءات. وضّح الأسعار والتوفر والتوصيل والمواعيد." },
        ],
      },
    },
    noteTitle: "معلومات عن الدفع",
    noteBody: "توفر FNAAD المعرض وأدوات التواصل. يتفق العميل والفنان مباشرة على دفع ثمن العمل وتسليمه؛ تحقق من جميع الشروط مع الفنان قبل الدفع. تتم معالجة اشتراك الفنان بشكل منفصل في مساحة الفنان.",
    action: "استكشف الأعمال الفنية",
    artistAction: "إنشاء حساب فنان",
    support: "تواصل مع الدعم",
  },
};

const ROLE_ICONS: Record<GuideRole, React.ComponentProps<typeof Ionicons>["name"]> = {
  visitor: "compass-outline",
  buyer: "bag-handle-outline",
  artist: "color-palette-outline",
};

export default function HowItWorksScreen() {
  const router = useRouter();
  const { language } = useLanguage();
  const { colors } = useTheme();
  const copy = GUIDE_COPY[language];
  const [role, setRole] = useState<GuideRole>("visitor");
  const section = copy.sections[role];
  const styles = createStyles(colors);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader title={copy.pageTitle} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.hero, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.heroIcon, { backgroundColor: colors.accent }]}>
            <Ionicons name="sparkles-outline" size={24} color={colors.accentText} />
          </View>
          <Text style={[styles.heroTitle, { color: colors.text }]}>{copy.heroTitle}</Text>
          <Text style={[styles.body, { color: colors.textMuted }]}>{copy.subtitle}</Text>
        </View>

        <View style={styles.roleTabs} accessibilityRole="tablist">
          {(Object.keys(copy.roles) as GuideRole[]).map((item) => {
            const selected = role === item;
            return (
              <Pressable
                key={item}
                onPress={() => setRole(item)}
                style={[
                  styles.roleTab,
                  { backgroundColor: selected ? colors.accent : colors.surface, borderColor: selected ? colors.accent : colors.border },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Ionicons name={ROLE_ICONS[item]} size={17} color={selected ? colors.accentText : colors.accent} />
                <Text style={[styles.roleTabText, { color: selected ? colors.accentText : colors.text }]}>{copy.roles[item]}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.sectionIntro, { borderLeftColor: colors.accent }]}>
          <Text style={[styles.eyebrow, { color: colors.accent }]}>{section.label}</Text>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>{section.title}</Text>
          <Text style={[styles.body, { color: colors.textMuted }]}>{section.intro}</Text>
        </View>

        {section.steps.map((step, index) => (
          <View key={step.title} style={[styles.stepCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={[styles.stepNumber, { backgroundColor: colors.accent }]}>
              <Text style={[styles.stepNumberText, { color: colors.accentText }]}>{index + 1}</Text>
            </View>
            <View style={styles.stepCopy}>
              <Text style={[styles.stepTitle, { color: colors.text }]}>{step.title}</Text>
              <Text style={[styles.body, { color: colors.textMuted }]}>{step.body}</Text>
            </View>
          </View>
        ))}

        <View style={[styles.noteCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Ionicons name="information-circle-outline" size={22} color={colors.accent} />
          <View style={styles.noteCopy}>
            <Text style={[styles.stepTitle, { color: colors.text }]}>{copy.noteTitle}</Text>
            <Text style={[styles.body, { color: colors.textMuted }]}>{copy.noteBody}</Text>
          </View>
        </View>

        <Pressable
          onPress={() => router.push(role === "artist" ? "/role-select" : "/(tabs)")}
          style={[styles.primaryButton, { backgroundColor: colors.accent }]}
          accessibilityRole="button"
        >
          <Text style={[styles.primaryButtonText, { color: colors.accentText }]}>{role === "artist" ? copy.artistAction : copy.action}</Text>
          <Ionicons name="arrow-forward" size={17} color={colors.accentText} />
        </Pressable>
        <Pressable onPress={() => router.push("/support")} style={styles.supportButton} accessibilityRole="button">
          <Text style={[styles.supportText, { color: colors.accent }]}>{copy.support}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function createStyles(colors: ReturnType<typeof useTheme>["colors"]) {
  return StyleSheet.create({
    container: { flex: 1 },
    content: { width: "100%", maxWidth: 820, alignSelf: "center", padding: 20, paddingBottom: 48 },
    hero: { borderWidth: 1, borderRadius: 18, padding: 20, alignItems: "center", marginBottom: 18 },
    heroIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", marginBottom: 12 },
    heroTitle: { fontSize: 22, fontWeight: "800", textAlign: "center", marginBottom: 7 },
    body: { fontSize: 14, lineHeight: 21 },
    roleTabs: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, marginBottom: 22 },
    roleTab: { minHeight: 42, borderWidth: 1, borderRadius: 24, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 },
    roleTabText: { fontSize: 13, fontWeight: "700" },
    sectionIntro: { borderLeftWidth: 3, paddingLeft: 14, marginBottom: 14 },
    eyebrow: { fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.7, marginBottom: 5 },
    sectionTitle: { fontSize: 19, fontWeight: "800", marginBottom: 5 },
    stepCard: { flexDirection: "row", alignItems: "flex-start", gap: 12, borderWidth: 1, borderRadius: 14, padding: 15, marginBottom: 10 },
    stepNumber: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 1 },
    stepNumberText: { fontSize: 13, fontWeight: "800" },
    stepCopy: { flex: 1, gap: 5 },
    stepTitle: { fontSize: 15, lineHeight: 20, fontWeight: "700" },
    noteCard: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderWidth: 1, borderRadius: 14, padding: 15, marginTop: 8 },
    noteCopy: { flex: 1, gap: 5 },
    primaryButton: { minHeight: 48, borderRadius: 12, paddingHorizontal: 16, marginTop: 18, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9 },
    primaryButtonText: { fontSize: 14, fontWeight: "800" },
    supportButton: { alignSelf: "center", paddingHorizontal: 14, paddingVertical: 13 },
    supportText: { fontSize: 13, fontWeight: "700" },
  });
}
