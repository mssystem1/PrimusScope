'use client';
import type {ComparisonGroup} from '@primusscope/data';
import {GroupedComparison} from './strategy-comparison';

const title='Network activity · period comparison';
export function NetworkComparison({data,snapshotId,periodLinks,periodLabels}:{data:ComparisonGroup;snapshotId:string;periodLinks:{label:string;href:string;active:boolean}[];periodLabels:{current:string;previous:string}}){
  const source='Registered Primus Network task contract · Base · canonical public event history.';
  const section=(name:string,caption:string,keys:string[])=>({name,caption,data:{...data,metrics:data.metrics.filter(m=>keys.includes(m.key))},source});
  const groups=[
    section('Network traffic','Event totals during each period',['SubmitTask','ReportResult']),
    section('Request coverage','Requests created in each period · reports observed by its end',['reportedRequests','unreportedRequests','reportCoverage','reportsPerRequest']),
    section('First-report latency','Seconds from request to its first observed report · lower is faster',['firstReportP50','firstReportP90']),
    section('Protocol activity','Public event counts · callbacks are not native task verdicts',['WithdrawBalance','CallbackFailed']),
  ];
  const date=(value:string|null)=>value?.replace('T',' ').replace(/\.\d{3}Z$/,' UTC')??'No measured coverage';
  return <GroupedComparison title={title} description="Compare traffic, request coverage and first-report latency with the preceding period." className="network-comparison" groups={groups} snapshotId={snapshotId} periodLinks={periodLinks} periodLabels={periodLabels}>
    <details className="panel-footnote strategy-comparison-details"><summary>Sources, coverage &amp; measurement times</summary>
      <dl><div><dt>{periodLabels.previous} · measured</dt><dd>{date(data.previous.coveredFrom)} – {date(data.previous.coveredTo)}</dd></div><div><dt>{periodLabels.current} · measured</dt><dd>{date(data.current.coveredFrom)} – {date(data.current.coveredTo)}</dd></div></dl>
      <p>Requests and reports are separate event totals. Coverage and latency use requests created within each window and reports observed by that window’s end. Reports per request count only matching reports. A request without a report is not an established failure; a report is not a native SUCCESS state or a cryptographic proof check.</p>
      <p>Coverage differences use percentage points (pp). A window with no requests has no coverage rate or reports-per-request average; a window with no matched reports has no measured latency. Missing history remains unavailable. CSV retains exact values, bounds, coverage and units.</p>
    </details>
  </GroupedComparison>;
}
