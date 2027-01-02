import type { GetServerSideProps } from 'next';
import Head from 'next/head';
import Link from 'next/link';
import { list } from '@vercel/blob';
import { Wordmark } from '@/components/v2/Wordmark';
import { Eyebrow } from '@/components/v2/Eyebrow';
import { DEFAULT_TICKET_TTL_DAYS, UNOFFICIAL_TICKET_NOTICE } from '@/utils/ticketCleanup';
import { exportMargins, getLayout, LAYOUTS } from '@/utils/layouts';
import { buildShareMessage } from '@/utils/shareMessage';
import { OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT } from '@/utils/ogImage';
import { cn } from '@/utils/cn';
import { pressableVariants } from '@/components/ui/variants';

interface TicketLandingProps {
  imageUrl: string;
  title: string;
  pageUrl: string;
  /** 히어로 img 고유 치수 — 비율 예약으로 CLS 방지(meta의 layout에서 도출, #199). */
  width: number;
  height: number;
  /** 카카오톡/SNS 카드용 가로 OG 이미지(#438, 발급 시점 정적 생성 t/{id}.og.jpg) — 없으면(레거시
   * 티켓) 세로 원본(imageUrl)으로 폴백하고 og:image:width/height도 그때만 싣는다. */
  ogImageUrl: string;
  ogDescription: string;
}

type LandingProps = TicketLandingProps | { expired: true } | { unavailable: true };

/**
 * 공유 퍼마링크 랜딩(#91 C2) — 레포 최초 SSR 페이지.
 *
 * 수신자가 링크를 열면 og:image가 붙은 미리보기를 보고 "나도 만들기"로 유입된다.
 * og는 SSR로만 채울 수 있어(크롤러는 JS 미실행) getServerSideProps가 필수다.
 * Blob public URL은 store suffix 때문에 id만으로 구성할 수 없어 list로 조회한다.
 */
export const getServerSideProps: GetServerSideProps<LandingProps> = async ({
  params,
  req,
  res,
}) => {
  // notFound 대신 404 상태코드 + 빈 상태 props — 페이지가 '만료된 링크예요' 안내를 그린다.
  // 성공한 티켓만 CDN에 캐시한다. 조회 실패에는 no-store를 명시한다.
  const expired = () => {
    res.statusCode = 404;
    return { props: { expired: true as const } };
  };
  const id = typeof params?.id === 'string' ? params.id : '';
  if (!id) return expired();

  let imageUrl = '';
  let ogImageUrl = '';
  let title = '';
  let titleOg = '';
  let releaseDate = '';
  // 기본은 portrait(무드 4개 중 3개) — meta에 layout이 있으면 그 비율로 덮어쓴다.
  let { width, height } = getLayout('minimal');
  try {
    // jpg(원본) + json(메타) + og.jpg(가로 OG 카드, #438) 최대 3개.
    const { blobs } = await list({ prefix: `t/${id}`, limit: 3 });
    const jpg = blobs.find((b) => b.pathname === `t/${id}.jpg`);
    if (!jpg) return expired();
    imageUrl = jpg.url;
    // og.jpg는 발급 시점에 실패했을 수 있는 부차 산출물(t/[id] 랜딩은 항상 원본으로 폴백) —
    // 없는 레거시/실패 티켓도 여기서 그냥 imageUrl(세로)로 떨어진다.
    ogImageUrl = blobs.find((b) => b.pathname === `t/${id}.og.jpg`)?.url ?? jpg.url;

    const json = blobs.find((b) => b.pathname === `t/${id}.json`);
    if (json) {
      try {
        const meta = (await fetch(json.url).then((r) => r.json())) as {
          title?: unknown;
          titleOg?: unknown;
          releaseDate?: unknown;
          layout?: unknown;
        };
        if (typeof meta?.title === 'string') title = meta.title;
        if (typeof meta?.titleOg === 'string') titleOg = meta.titleOg;
        if (typeof meta?.releaseDate === 'string') releaseDate = meta.releaseDate;
        // 알 수 없는/이름이 바뀐 layout 값은 무시하고 portrait 기본값 유지 — getLayout은
        // 미지의 id를 minimal로 흡수하지만, 그건 landscape 티켓에 잘못된 비율을 줄 수 있다.
        const spec = LAYOUTS.find((l) => l.id === meta?.layout);
        if (spec) ({ width, height } = spec);
      } catch {
        // 메타 조회 실패는 치명적이지 않다 — 이미지로 링크는 동작하고 og:title만 기본값으로.
      }
    }
  } catch {
    // 조회가 실패하면 실제 만료를 판정할 수 없다. 장애 화면이 캐시에 남지 않도록 한다.
    res.statusCode = 503;
    res.setHeader('Cache-Control', 'no-store');
    return { props: { unavailable: true } };
  }

  // 공유 시트 문구와 같은 소스(buildShareMessage) — 제목·원제·연도를 한 목소리로 묶는다(#438).
  // 레거시 메타(titleOg·releaseDate 없음)엔 no-op이라 하위호환 안전.
  const ogDescription = buildShareMessage({ title, titleOg, releaseDate }).text;

  // og:url·og:image는 절대 URL이어야 크롤러가 해석한다. imageUrl(blob)은 이미 절대 URL.
  // host 헤더가 비면(드물지만) 'https:///t/id' 같은 기형 URL이 나오므로 VERCEL_URL로 막는다.
  const hostHeader = req.headers.host ?? process.env.VERCEL_URL ?? 'localhost:3000';
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(protoHeader)
    ? protoHeader[0]
    : protoHeader ?? (hostHeader.startsWith('localhost') ? 'http' : 'https');
  const pageUrl = `${proto}://${hostHeader}/t/${id}`;

  // 티켓은 발급 후 불변이라 SSR 결과를 엣지에 캐시한다(#194) — 같은 링크 반복 열람·크롤러
  // 언프롤이 CDN HIT로 빠져 per-view 함수 invocation과 list() advanced op를 없앤다. 성공
  // 경로에만 건다(404·일시 조회 실패는 캐시 안 함). s-maxage(1h) + SWR(1h)로, 만료 삭제된
  // 티켓이 캐시로 남는 최대 창을 ~2h로 제한한다(SWR 동안 스테일 서빙 후 revalidate가 404로
  // 갱신). SWR을 길게 두면 삭제 티켓이 그만큼 더 노출되므로 s-maxage와 같은 1h로 맞춘다.
  res.setHeader(
    'Cache-Control',
    'public, s-maxage=3600, stale-while-revalidate=3600',
  );

  // 공유 JPEG은 티켓에 인쇄 여백을 두른 크기다.
  const margin = exportMargins(width, height);
  width += margin.x * 2;
  height += margin.y * 2;

  return { props: { imageUrl, title, pageUrl, width, height, ogImageUrl, ogDescription } };
};

// 정상 · 만료 · 장애 화면이 함께 쓰는 홈 링크 헤더와 CTA 모양(#138 브랜딩 · #491 CTA 슬림화).
const CTA_CLASS = cn(pressableVariants(), 'inline-flex min-h-touch items-center justify-center rounded-field-sm bg-accent px-6 text-body font-semibold text-accent-ink transition-colors hover:bg-accent-hover');

function BrandHeader() {
  return (
    <header className="flex h-14 shrink-0 items-center border-b border-hair bg-s1 px-4">
      <Link href="/" className="flex items-center gap-2" aria-label="FILME 홈">
        <Wordmark />
      </Link>
    </header>
  );
}

export default function TicketLanding(props: LandingProps) {
  if ('unavailable' in props) return <EmptyLanding retry />;
  if ('expired' in props) return <EmptyLanding />;
  return <TicketView {...props} />;
}

function EmptyLanding({ retry = false }: { retry?: boolean }) {
  const message = retry ? '티켓을 불러오지 못했어요' : '만료된 링크예요';
  return (
    <>
      <Head>
        <title>{message} · FILME</title>
      </Head>
      <div className="app-canvas flex min-h-[100dvh] flex-col">
        <BrandHeader />
        <main className="flex flex-1 flex-col items-center justify-center gap-6 px-5 py-6 text-center">
          <h1 className="text-display font-semibold text-ink">{message}</h1>
          {retry ? (
            <button type="button" className={CTA_CLASS} onClick={() => window.location.reload()}>
              다시 시도
            </button>
          ) : (
            <Link href="/" className={CTA_CLASS}>나도 티켓 만들기</Link>
          )}
        </main>
      </div>
    </>
  );
}

function TicketView({ imageUrl, title, pageUrl, width, height, ogImageUrl, ogDescription }: TicketLandingProps) {
  const ogTitle = title ? `${title} · 포토티켓` : '포토티켓';
  // 가로 OG 카드(#438)가 있으면 1200×630, 없으면(레거시 티켓 og.jpg 미생성) 원본 세로 치수로
  // 폴백 — og:image가 실제로 가리키는 이미지와 항상 일치해야 크롤러 프리뷰가 안 어긋난다.
  const usingOgCard = ogImageUrl !== imageUrl;
  const ogImageWidth = usingOgCard ? OG_IMAGE_WIDTH : width;
  const ogImageHeight = usingOgCard ? OG_IMAGE_HEIGHT : height;

  return (
    <>
      <Head>
        <title>{ogTitle}</title>
        <meta name="description" content={ogDescription} />
        <meta property="og:type" content="website" />
        <meta property="og:title" content={ogTitle} />
        <meta property="og:description" content={ogDescription} />
        <meta property="og:image" content={ogImageUrl} />
        <meta property="og:image:width" content={String(ogImageWidth)} />
        <meta property="og:image:height" content={String(ogImageHeight)} />
        <meta property="og:url" content={pageUrl} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={ogTitle} />
        <meta name="twitter:description" content={ogDescription} />
        <meta name="twitter:image" content={ogImageUrl} />
      </Head>

      {/* 메인 앱과 같은 브랜드 정체성 — app-canvas 노이즈 배경 + Sprocket·FILME 워드마크.
          단색 bg-s1 한 장이던 랜딩을 헤더·배경·티켓 위계로 끌어올려 "같은 서비스"
          인상을 만든다(#138 브랜딩). 라이트·다크는 _document themeScript가 html에 건
          .theme-dark를 그대로 상속하므로 토큰만 쓰면 양쪽에서 동작한다. */}
      <div className="app-canvas flex min-h-[100dvh] flex-col">
        <BrandHeader />

        {/* 세로 예산(#491): 진입 즉시 CTA가 폴드 위에 서야 한다. py-12/gap-10 + 높이 캡 없는
            티켓(세로 무드 ~613px)이면 일반 폰에서 CTA가 스크롤 아래로 밀렸다 — 패딩·간격을
            조이고 티켓엔 아래 max-h 캡을 건다. */}
        <main className="flex flex-1 flex-col items-center justify-center gap-6 px-5 py-6">
          {/* heading 랜드마크 — 시각 워드마크는 홈 링크(nav)라 별도 sr-only h1로 페이지 주제를 노출(#199). */}
          <h1 className="sr-only">{ogTitle}</h1>
          {/* 그림자·perspective만으로 "프리미엄 티켓 한 장"의 물성을 표현한다(#389 — 기울임은
              브랜드 보이스인 정밀함과 불일치해 제거). */}
          {/* 높이 예산(#491)은 img가 아니라 **래퍼 폭**에 건다. img에 max-h를 걸려면 폭도 auto여야
              비율이 유지되는데, 폭이 auto면 로드 전 고유 치수가 없어 슬롯이 0이 되고 #199의 비율
              예약(width/height 속성)이 죽어 이미지가 도착하는 순간 ~600px CLS가 난다. 대신 45dvh를
              티켓 비율로 나눠 폭 상한으로 환산하면 img는 w-full/h-auto 그대로 두고도 높이가 45dvh를
              못 넘는다 — 예약도 살고 캡도 선다. 비율은 무드마다 달라 props에서 읽는다.
              **vh가 아니라 dvh**(#550 리뷰 P1) — 정적 vh는 Safari 동적 툴바가 떠 있는 실기기에서
              가시 높이보다 크게 잡혀 캡이 헐거워지고 CTA가 폴드 아래로 밀린다. 같은 클래스 결함이
              `ResultStage.tsx`에 #380으로 기록돼 있고 이 파일 외곽 컨테이너도 이미 100dvh다. */}
          <div
            className="w-full"
            style={{ perspective: '1200px', maxWidth: `min(24rem, calc(45dvh * ${width} / ${height}))` }}
          >
            {/* next/image 미사용 — Blob 원격 도메인이라 일반 img 사용 */}
            <img
              src={imageUrl}
              alt={ogTitle}
              width={width}
              height={height}
              fetchPriority="high"
              className="h-auto w-full rounded-card border border-hair shadow-pop"
            />
          </div>

          <div className="flex flex-col items-center gap-3 text-center">
            <Eyebrow as="p" tone="faint">
              FILME · Photoplay Premium Ticket
            </Eyebrow>
            <p className="text-body text-ink-2">
              영화 포스터로 시네마틱한 포토티켓을 만들어 보세요.
            </p>
            {/* CTA 슬림화(#491) — 44px는 탭 타깃 하한이라 더 낮추지 않는다. */}
            <Link
              href="/"
              className={cn(CTA_CLASS, 'mt-1')}
            >
              나도 티켓 만들기
            </Link>
          </div>
        </main>

        {/* disclaimer(#179) — 공유 링크 수신자에게 만료·비공식·양도불가 고지(만료일 단일 출처).
            CTA 바로 아래의 눈에 띄는 위치는 긴급함을 만들어 브랜드 톤과 안 맞으므로 페이지
            최하단 저대비 캡션으로 내린다(#389). */}
        <footer className="shrink-0 px-5 pb-4 text-center">
          <p className="break-keep text-micro leading-snug text-ink-2">
            {/* 실제 정리 시각은 운영 설정과 cron에 따라 달라진다. 수신자에게는 생성 기준 기본 기간을 알린다. */}
            링크의 기본 유효기간은 만든 날부터 {DEFAULT_TICKET_TTL_DAYS}일이에요. {UNOFFICIAL_TICKET_NOTICE}
          </p>
        </footer>
      </div>
    </>
  );
}
