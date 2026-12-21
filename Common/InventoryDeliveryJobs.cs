using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.Caching;
using System.Threading;

namespace GTX.Common {
    internal sealed class InventoryDeliveryReceipt {
        internal InventoryDeliveryReceipt(bool success, string message, bool verificationWarning = false) {
            Success = success;
            Message = message;
            VerificationWarning = verificationWarning;
        }

        internal bool Success { get; }
        internal string Message { get; }
        internal bool VerificationWarning { get; }
    }

    internal static class InventoryDeliveryJobs {
        private static readonly MemoryCache Receipts = new MemoryCache("GTX.InventoryDelivery");
        private static readonly object Gate = new object();
        private static readonly Dictionary<InventoryExportProvider, Job> ActiveJobs = new Dictionary<InventoryExportProvider, Job>();
        private static readonly InventoryDeliveryReceipt WrongDelivery = new InventoryDeliveryReceipt(false, "Start a new inventory delivery.");

        private sealed class Job {
            internal Job(Guid id, string owner, InventoryExportProvider provider) {
                Id = id;
                Owner = owner;
                Provider = provider;
            }

            internal Guid Id { get; }
            internal string Owner { get; }
            internal InventoryExportProvider Provider { get; }
            internal InventoryDeliveryReceipt Receipt { get; set; }
            internal string Step { get; set; }
            internal bool Running { get; set; }
        }

        internal static InventoryDeliveryReceipt Start(Guid id, string owner, InventoryExportProvider provider,
            Action<Action<CancellationToken>> queue, Func<Action<string>, InventoryDeliveryReceipt> send) {
            Job job;
            lock (Gate) {
                var existing = FindJob(id);
                if (existing != null) {
                    return existing.Owner == owner && existing.Provider == provider ? existing.Receipt : WrongDelivery;
                }
                if (ActiveJobs.ContainsKey(provider)) {
                    return new InventoryDeliveryReceipt(false, "An inventory delivery is already in progress. Wait for it to finish.");
                }

                job = new Job(id, owner, provider);
                ActiveJobs.Add(provider, job);
            }

            try {
                queue(cancellation => {
                    lock (Gate) {
                        if (job.Receipt != null || job.Running) return;
                        job.Running = true;
                    }
                    var receipt = new InventoryDeliveryReceipt(false, "Delivery could not be confirmed. Check the provider feed before sending again.");
                    try {
                        receipt = cancellation.IsCancellationRequested
                            ? new InventoryDeliveryReceipt(false, "Delivery stopped before it started. Try again.")
                            : send(step => {
                                lock (Gate) job.Step = step;
                            });
                    }
                    catch (Exception ex) {
                        Trace.TraceError("Inventory delivery {0:N} failed. Error type: {1}.", id, ex.GetType().Name);
                    }
                    finally {
                        Finish(job, receipt);
                    }
                });
            }
            catch (Exception ex) {
                Trace.TraceWarning("Inventory delivery {0:N} could not be queued. Error type: {1}.", id, ex.GetType().Name);
                Finish(job, new InventoryDeliveryReceipt(false, "Delivery could not start. Try again."), queueRejected: true);
            }

            lock (Gate) return job.Receipt;
        }

        internal static (bool Found, InventoryDeliveryReceipt Receipt, string Step) Read(Guid id, string owner) {
            lock (Gate) {
                var job = FindJob(id);
                return job != null && job.Owner == owner ? (true, job.Receipt, job.Step) : (false, null, null);
            }
        }

        internal static (bool Found, InventoryDeliveryReceipt Receipt, string Step) ReadForStart(Guid id, string owner, InventoryExportProvider provider) {
            lock (Gate) {
                var job = FindJob(id);
                if (job == null) return (false, null, null);
                return job.Owner == owner && job.Provider == provider ? (true, job.Receipt, job.Step) : (true, WrongDelivery, null);
            }
        }

        private static Job FindJob(Guid id) {
            foreach (var active in ActiveJobs.Values) {
                if (active.Id == id) return active;
            }
            return Receipts.Get(id.ToString("N")) as Job;
        }

        private static void Finish(Job job, InventoryDeliveryReceipt receipt, bool queueRejected = false) {
            lock (Gate) {
                if (!ActiveJobs.TryGetValue(job.Provider, out var active) || active != job || (queueRejected && job.Running)) return;
                job.Receipt = receipt;
                ActiveJobs.Remove(job.Provider);
                Receipts.Set(job.Id.ToString("N"), job, DateTimeOffset.UtcNow.AddMinutes(10));
            }
        }
    }
}
