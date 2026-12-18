import { Select, Button } from '..';

// Overview page header: title + live status + the date-range / branch selects.
// Selects are controlled (data-ready) via props.
// Mobile (DS "Preview on your site" row): the preview button moves into the header,
// and the filters become a sideways-scrolling chip row. Desktop is unchanged.
export default function OverviewHeader({
  live, rangeValue, rangeOptions, onRangeChange, branchValue, branchOptions, onBranchChange, onPreview
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex flex-col gap-3">
        <div>
          <h1 className="orb-page-title text-orb-ink">Overview</h1>
          <div className="mt-1 flex items-center gap-1.5">
            <span className="size-1.5 rounded-[3px] bg-orb-ink" />
            <span className="orb-small text-orb-secondary">{live}</span>
          </div>
        </div>
        {/* Mobile "Preview on your site" button commented out (was lg:hidden =
            mobile-only). Now hidden on both desktop and mobile. */}
        {/* <Button variant="secondary" size="md" onClick={onPreview} className="self-start lg:hidden">Preview on your site</Button> */}
      </div>
      <div className="-mx-5 flex items-center gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:flex-wrap sm:gap-3 sm:overflow-visible sm:px-0 sm:pb-0">
        <Select className="shrink-0" ariaLabel="Date range" value={rangeValue} options={rangeOptions} onChange={onRangeChange} />
        {/* Branch filter commented out; props kept wired for easy restore. */}
        {/* <Select className="shrink-0" ariaLabel="Branch" value={branchValue} options={branchOptions} onChange={onBranchChange} /> */}
      </div>
    </div>
  );
}
